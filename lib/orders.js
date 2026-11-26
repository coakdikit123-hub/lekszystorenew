import crypto from 'node:crypto';

export const FINAL_ORDER_STATUSES = ['cancelled', 'rejected', 'expired'];
export const COMPLETED_ORDER_STATUSES = ['completed', 'paid'];
const ACCESS_TOKEN_BYTES = 24;

export function getOrderTotal(order) {
    const value = Number(order?.total ?? order?.totalAmount ?? 0);
    return Number.isFinite(value) ? value : 0;
}

export function getOrderQuantity(order) {
    const quantity = Number.parseInt(order?.quantity, 10);
    return Number.isSafeInteger(quantity) && quantity > 0 ? quantity : 1;
}

export function normalizeWhatsapp(value) {
    let digits = String(value || '').replace(/\D/g, '');
    if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
    return digits;
}

export function isCompleted(order) {
    return COMPLETED_ORDER_STATUSES.includes(order?.status);
}

export function toComparableDate(value) {
    if (!value) return null;
    if (value instanceof Date) return value;
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function generateOrderAccessToken() {
    return crypto.randomBytes(ACCESS_TOKEN_BYTES).toString('hex');
}

export function generateTransactionId() {
    return `#LS-${Date.now()}-${crypto.randomBytes(8).toString('hex')}`;
}

export function hashOrderAccessToken(token) {
    return crypto.createHash('sha256').update(token).digest('hex');
}

export function orderAccessMatches(order, token) {
    if (!order?.accessToken) return true;
    if (!token) return false;
    const expected = Buffer.from(order.accessToken, 'hex');
    const received = Buffer.from(hashOrderAccessToken(token), 'hex');
    return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}

export async function withTransaction(db, work) {
    const session = db.client.startSession();
    try {
        return await session.withTransaction(() => work(session), {
            readConcern: { level: 'snapshot' },
            writeConcern: { w: 'majority' }
        });
    } finally {
        await session.endSession();
    }
}

export async function releaseOrderReservationInSession(db, orderId, session) {
    const transactions = db.collection('transactions');
    const order = await transactions.findOne({ _id: orderId }, { session });
    if (!order || order.stockRestored === true || !FINAL_ORDER_STATUSES.includes(order.status)) return false;

    const reservedQuantity = Number(order.reservedQuantity ?? order.quantity);
    if (order.stockReserved === true) {
        if (!Number.isSafeInteger(reservedQuantity) || reservedQuantity < 1 || reservedQuantity > 20 || !Number.isSafeInteger(order.productId)) {
            throw new Error('Data reservasi stok tidak valid. Perbaiki data pesanan sebelum melanjutkan.');
        }
        const stockResult = await db.collection('products').updateOne(
            { id: order.productId },
            { $inc: { stock: reservedQuantity }, $set: { updatedAt: new Date().toISOString() } },
            { session }
        );
        if (stockResult.matchedCount !== 1) {
            throw new Error('Produk pesanan tidak ditemukan. Stok belum ditandai kembali.');
        }
    }

    const accountIds = Array.isArray(order.digitalDelivery?.accountIds) ? order.digitalDelivery.accountIds : [];
    if (accountIds.length) {
        await db.collection('digital_accounts').updateMany(
            { _id: { $in: accountIds }, transactionId: order.transactionId, status: { $ne: 'sent' } },
            {
                $set: { status: 'available', updatedAt: new Date() },
                $unset: { transactionId: '', reservedAt: '', assignedAt: '' }
            },
            { session }
        );
    }

    if (isCompleted(order) && order.salesCounted === true) {
        await db.collection('stats').updateOne(
            { key: 'total_sold' },
            { $inc: { value: -reservedQuantity } },
            { upsert: true, session }
        );
    }

    await transactions.updateOne(
        { _id: order._id },
        {
            $set: {
                stockRestored: true,
                reservationReleasedAt: new Date(),
                'digitalDelivery.status': accountIds.length ? 'released' : order.digitalDelivery?.status,
                updatedAt: new Date()
            }
        },
        { session }
    );
    return true;
}

export async function releaseOrderReservation(db, order) {
    if (!order?._id) return false;
    return withTransaction(db, session => releaseOrderReservationInSession(db, order._id, session));
}

export async function expirePendingOrders(db) {
    const now = new Date();
    let processed = 0;
    let lastId = null;

    for (let pass = 0; pass < 20; pass += 1) {
        const filter = { status: 'awaiting_payment', $or: [{ paymentProofUploadedAt: { $exists: false } }, { paymentProofUploadedAt: null }] };
        if (lastId) filter._id = { $gt: lastId };
        const candidates = await db.collection('transactions').find(filter).sort({ _id: 1 }).limit(200).toArray();
        if (!candidates.length) break;
        lastId = candidates[candidates.length - 1]._id;

        for (const candidate of candidates) {
            const expiry = toComparableDate(candidate.expiresAt);
            const createdAt = toComparableDate(candidate.createdAt);
            const overdue = expiry ? expiry <= now : createdAt && createdAt.getTime() <= now.getTime() - 24 * 60 * 60 * 1000;
            if (!overdue) continue;
            const released = await withTransaction(db, async session => {
                const result = await db.collection('transactions').updateOne(
                    { _id: candidate._id, status: 'awaiting_payment', paymentProofUploadedAt: candidate.paymentProofUploadedAt || null },
                    {
                        $set: {
                            status: 'expired',
                            adminNote: 'Pesanan kedaluwarsa karena pembayaran belum dikonfirmasi dalam 24 jam.',
                            updatedAt: now
                        }
                    },
                    { session }
                );
                if (result.modifiedCount !== 1) return false;
                return releaseOrderReservationInSession(db, candidate._id, session);
            });
            if (released) processed += 1;
        }
    }
    return processed;
}

export function publicOrder(order) {
    const statusLabels = {
        awaiting_payment: 'Menunggu pembayaran',
        pending: 'Bukti pembayaran sedang diperiksa admin',
        completed: 'Pembayaran disetujui, pesanan selesai',
        paid: 'Pembayaran disetujui, pesanan selesai',
        cancelled: 'Pesanan dibatalkan',
        rejected: 'Pembayaran ditolak, hubungi admin',
        expired: 'Pesanan kedaluwarsa'
    };
    return {
        transactionId: order.transactionId,
        productName: order.productName,
        productId: order.productId,
        quantity: getOrderQuantity(order),
        total: getOrderTotal(order),
        status: order.status || 'pending',
        statusLabel: statusLabels[order.status] || statusLabels.pending,
        createdAt: order.createdAt,
        expiresAt: order.expiresAt || null,
        paymentProofUploaded: Boolean(order.paymentProofUploadedAt),
        adminNote: order.adminNote || '',
        deliveryMethod: 'Admin mengirim detail akun secara manual melalui WhatsApp setelah pembayaran disetujui.',
        deliveryStatus: order.digitalDelivery?.status === 'sent' ? 'Akun sudah ditandai terkirim oleh admin.' : 'Menunggu pengiriman manual oleh admin.'
    };
}

export function requestFingerprint(req, scope) {
    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || 'unknown';
    return crypto.createHash('sha256').update(`${scope}:${ip}`).digest('hex');
}

export async function checkRateLimit(db, req, scope, limit = 10, windowMs = 15 * 60 * 1000) {
    const key = requestFingerprint(req, scope);
    const now = Date.now();
    const withinWindow = { $gt: ['$windowStart', now - windowMs] };
    const result = await db.collection('rate_limits').findOneAndUpdate(
        { _id: key },
        [{
            $set: {
                count: { $cond: [withinWindow, { $add: [{ $ifNull: ['$count', 0] }, 1] }, 1] },
                windowStart: { $cond: [withinWindow, '$windowStart', now] },
                expiresAt: new Date(now + windowMs)
            }
        }],
        { upsert: true, returnDocument: 'after' }
    );
    await db.collection('rate_limits').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }).catch(() => {});
    return result.count <= limit;
}
