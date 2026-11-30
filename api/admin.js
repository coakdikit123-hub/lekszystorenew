// ================================================================
// FILE: api/admin.js
// DESKRIPSI: Backend utama untuk panel admin LekszyStore
// TEKNOLOGI: Node.js + Express + MongoDB (serverless Vercel)
// ================================================================

import { ObjectId } from 'mongodb';
import clientPromise from '../lib/db.js';
import { allocateProductId } from '../lib/products.js';
import { expirePendingOrders, getOrderQuantity, getOrderTotal, releaseOrderReservation, releaseOrderReservationInSession, withTransaction } from '../lib/orders.js';
import { auditAction } from '../lib/audit.js';

async function connectToDatabase() {
    const client = await clientPromise;
    return client.db(process.env.DB_NAME || 'lekszystore');
}

// ================================================================
// AUTHENTIKASI MIDDLEWARE
// ================================================================
function authenticate(req) {
    const authHeader = req.headers.authorization;
    if (!authHeader) {
        return false;
    }

    const token = authHeader.split(' ')[1]; // Bearer <token>
    const adminToken = process.env.ADMIN_API_TOKEN;

    if (!adminToken || token !== adminToken) {
        return false;
    }

    return true;
}

// ================================================================
// HELPER: Konversi string ke ObjectId
// ================================================================
function toObjectId(id) {
    try {
        return new ObjectId(id);
    } catch (e) {
        return null;
    }
}

// Batasi gambar kategori: URL http(s) atau data URL gambar yang wajar.
function normalizeCategoryImage(value) {
    const image = String(value || '').trim();
    if (!image) return '';
    if (image.length > 1500000) return '';
    if (/^https?:\/\//i.test(image)) return image;
    if (/^data:image\/(jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(image)) return image;
    return '';
}

function getProductFilter(id) {    if (typeof id === 'number' && Number.isSafeInteger(id)) {
        return { id };
    }
    if (typeof id === 'string' && /^\d+$/.test(id.trim())) {
        const numericId = Number(id);
        if (Number.isSafeInteger(numericId)) return { id: numericId };
    }
    const objectId = toObjectId(id);
    return objectId ? { _id: objectId } : null;
}

async function ensureProductIds(db) {
    const collection = db.collection('products');
    const productsWithoutId = await collection.find({
        $or: [{ id: { $exists: false } }, { id: null }]
    }).sort({ createdAt: 1, _id: 1 }).toArray();

    for (const product of productsWithoutId) {
        const newId = await allocateProductId(db);
        const result = await collection.updateOne(
            { _id: product._id, $or: [{ id: { $exists: false } }, { id: null }] },
            { $set: { id: newId } }
        );
    }
}

// ================================================================
// HANDLER UTAMA (Vercel Serverless)
// ================================================================
export default async function handler(req, res) {
    // ---- CORS ----
    res.setHeader('Access-Control-Allow-Credentials', true);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
    res.setHeader(
        'Access-Control-Allow-Headers',
        'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization'
    );

    if (req.method === 'OPTIONS') {
        res.status(200).end();
        return;
    }

    // ---- AUTHENTIKASI ----
    if (!authenticate(req)) {
        return res.status(401).json({ error: 'Unauthorized: Invalid or missing token' });
    }

    try {
        const db = await connectToDatabase();

        // ---- AMBIL PARAMETER ----
        const { action } = req.method === 'GET' ? req.query : req.body;

        // ================================================================
        // 1. PRODUK
        // ================================================================
        if (action === 'list') {
            await ensureProductIds(db);
            const products = await db.collection('products').find({}).sort({ order: 1, id: 1 }).toArray();
            return res.status(200).json(products);
        }

        // Urutan tampil produk/kategori diatur admin lewat tombol naik-turun.
        if (action === 'reorder') {
            const kind = ['categories', 'announcements'].includes(req.body.kind) ? req.body.kind : 'products';
            const ids = Array.isArray(req.body.ids) ? req.body.ids.slice(0, 500) : [];
            if (!ids.length) {
                return res.status(400).json({ error: 'Daftar urutan kosong' });
            }
            const collection = db.collection(kind);
            const stamp = new Date().toISOString();
            await Promise.all(ids.map((raw, index) => {
                if (kind === 'categories') {
                    const name = String(raw || '').trim();
                    return name ? collection.updateOne({ name }, { $set: { order: index, updatedAt: stamp } }) : null;
                }
                if (kind === 'announcements') {
                    const objectId = toObjectId(raw);
                    return objectId ? collection.updateOne({ _id: objectId }, { $set: { order: index, updatedAt: stamp } }) : null;
                }
                const filter = getProductFilter(raw);
                return filter ? collection.updateOne(filter, { $set: { order: index, updatedAt: stamp } }) : null;
            }));
            await auditAction(db, req, `reorder_${kind}`, { target: kind });
            return res.status(200).json({ success: true });
        }

        if (action === 'add') {
            const { product } = req.body;
            if (!product || !product.name) {
                return res.status(400).json({ error: 'Nama produk wajib diisi' });
            }
            const { id: _ignoredId, _id: _ignoredObjectId, image: _ignoredImage, ...productData } = product;
            productData.category = String(productData.category || '').trim().toLowerCase().replace(/\s+/g, '') || 'lainnya';
            const newId = await allocateProductId(db);
            const lastOrder = (await db.collection('products').find({}, { projection: { order: 1 } }).sort({ order: -1 }).limit(1).toArray())[0]?.order ?? -1;
            const result = await db.collection('products').insertOne({
                ...productData,
                image: '',
                id: newId,
                order: lastOrder + 1,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
            });
            await auditAction(db, req, 'add_product', { target: `id:${newId}`, detail: { name: product.name } });
            return res.status(200).json({ success: true, id: newId, _id: result.insertedId });
        }

        if (action === 'edit') {
            const { product } = req.body;
            if (!product || !product.id) {
                return res.status(400).json({ error: 'ID produk wajib diisi' });
            }
            const filter = getProductFilter(product.id);
            if (!filter) {
                return res.status(400).json({ error: 'ID produk tidak valid' });
            }
            const { id, _id, image: _ignoredImage, ...productData } = product;
            if (productData.category !== undefined) {
                productData.category = String(productData.category || '').trim().toLowerCase().replace(/\s+/g, '') || 'lainnya';
            }
            const result = await db.collection('products').updateOne(
                filter,
                { $set: { ...productData, image: '', updatedAt: new Date().toISOString() } }
            );
            if (result.matchedCount === 0) {
                return res.status(404).json({ error: 'Produk tidak ditemukan' });
            }
            await auditAction(db, req, 'edit_product', { target: `id:${product.id}`, detail: productData });
            return res.status(200).json({ success: true });
        }

        if (action === 'delete') {
            const { id } = req.body;
            const filter = getProductFilter(id);
            if (!filter) {
                return res.status(400).json({ error: 'ID produk tidak valid' });
            }
            const result = await db.collection('products').deleteOne(filter);
            if (result.deletedCount === 0) {
                return res.status(404).json({ error: 'Produk tidak ditemukan' });
            }
            await auditAction(db, req, 'delete_product', { target: `id:${id}` });
            return res.status(200).json({ success: true });
        }

        // ================================================================
        // 2. TRANSAKSI / PESANAN
        // ================================================================
        if (action === 'transactions') {
            await expirePendingOrders(db);
            const orders = await db.collection('transactions')
                .find({})
                .sort({ createdAt: -1 })
                .toArray();
            return res.status(200).json(orders.map(order => {
                const { paymentProof, accessToken, ...safeOrder } = order;
                return { ...safeOrder, total: getOrderTotal(order), hasPaymentProof: Boolean(paymentProof?.data) };
            }));
        }

        if (action === 'paymentProof') {
            const { transactionId } = req.query;
            const order = await db.collection('transactions').findOne(
                { transactionId: String(transactionId || '') },
                { projection: { 'paymentProof.data': 1, 'paymentProof.mimeType': 1 } }
            );
            if (!order?.paymentProof?.data || !/^image\/(jpeg|png|webp)$/.test(order.paymentProof.mimeType)) {
                return res.status(404).json({ error: 'Bukti pembayaran tidak ditemukan' });
            }
            res.setHeader('Content-Type', order.paymentProof.mimeType);
            res.setHeader('Cache-Control', 'private, no-store');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            return res.status(200).end(Buffer.from(order.paymentProof.data, 'base64'));
        }

        if (action === 'updateOrder') {
            const { transactionId, status, note = '' } = req.body;
            const allowedStatuses = ['awaiting_payment', 'pending', 'completed', 'cancelled', 'rejected'];
            if (!transactionId || !allowedStatuses.includes(status)) {
                return res.status(400).json({ error: 'ID pesanan atau status tidak valid' });
            }
            const order = await db.collection('transactions').findOne({ transactionId });
            if (!order) return res.status(404).json({ error: 'Pesanan tidak ditemukan' });
            if (order.status === status && String(order.adminNote || '') === String(note).slice(0, 1000)) {
                return res.status(200).json({ success: true, status });
            }

            const wasCompleted = order.status === 'completed' || order.status === 'paid';
            const willBeCompleted = status === 'completed';
            if (wasCompleted && !willBeCompleted) {
                return res.status(409).json({ error: 'Pesanan yang sudah selesai tidak dapat dibatalkan atau ditolak. Hubungi pembeli untuk penanganan manual.' });
            }
            if (willBeCompleted && ['cancelled', 'rejected', 'expired'].includes(order.status)) {
                return res.status(409).json({ error: 'Pesanan yang sudah dibatalkan/kedaluwarsa tidak dapat diselesaikan. Buat pesanan baru.' });
            }
            const quantity = getOrderQuantity(order);
            const salesCounted = order.salesCounted !== false;
            const salesUpdate = willBeCompleted
                ? { salesCounted: true }
                : {};
            await withTransaction(db, async session => {
                const result = await db.collection('transactions').updateOne(
                    {
                        _id: order._id,
                        status: order.status,
                        paymentProofUploadedAt: order.paymentProofUploadedAt || null
                    },
                    {
                        $set: {
                            status,
                            adminNote: String(note || '').trim().slice(0, 1000),
                            updatedAt: new Date(),
                            ...(willBeCompleted ? { completedAt: new Date() } : {}),
                            ...salesUpdate
                        }
                    },
                    { session }
                );
                if (result.modifiedCount !== 1) {
                    throw new Error('ORDER_CONCURRENT_UPDATE');
                }

                if (willBeCompleted && order.digitalDelivery?.accountIds?.length) {
                    const accounts = await db.collection('digital_accounts').updateMany(
                        {
                            _id: { $in: order.digitalDelivery.accountIds },
                            transactionId,
                            status: { $in: ['reserved', 'assigned'] }
                        },
                        { $set: { status: 'assigned', assignedAt: new Date(), updatedAt: new Date() } },
                        { session }
                    );
                    if (accounts.matchedCount !== quantity) throw new Error('ORDER_ACCOUNTS_CHANGED');
                }

                if (willBeCompleted && !salesCounted) {
                    await db.collection('stats').updateOne(
                        { key: 'total_sold' },
                        { $inc: { value: quantity } },
                        { upsert: true, session }
                    );
                }
                if (['cancelled', 'rejected'].includes(status)) {
                    await releaseOrderReservationInSession(db, order._id, session);
                }
            });
            await auditAction(db, req, 'update_order', { target: transactionId, detail: { from: order.status, to: status, note } });
            return res.status(200).json({ success: true, status });
        }

        if (action === 'deleteOrder') {
            const { transactionId } = req.body;
            if (!transactionId) {
                return res.status(400).json({ error: 'transactionId wajib diisi' });
            }
            const order = await db.collection('transactions').findOne({ transactionId });
            if (!order) return res.status(404).json({ error: 'Pesanan tidak ditemukan' });
            await releaseOrderReservation(db, order);
            const result = await db.collection('transactions').deleteOne({ _id: order._id });
            if (result.deletedCount === 0) {
                return res.status(404).json({ error: 'Pesanan tidak ditemukan' });
            }
            await auditAction(db, req, 'delete_order', { target: transactionId });
            return res.status(200).json({ success: true });
        }

        // ================================================================
        // 2B. INVENTARIS AKUN DIGITAL (KHUSUS ADMIN)
        // ================================================================
        if (action === 'digitalAccounts') {
            const productId = Number(req.query.productId);
            if (!Number.isSafeInteger(productId)) {
                return res.status(400).json({ error: 'ID produk tidak valid' });
            }
            // Normalisasi: akun lama mungkin menyimpan productId sebagai string,
            // jadi cocokkan angka maupun string agar tidak ada akun yang hilang.
            const accounts = await db.collection('digital_accounts').find({ $or: [{ productId }, { productId: String(productId) }] })
                .sort({ createdAt: -1 }).limit(1000).toArray();
            return res.status(200).json(accounts);
        }

        if (action === 'addDigitalAccounts') {
            const { productId, entries } = req.body;
            if (!Number.isSafeInteger(Number(productId))) {
                return res.status(400).json({ error: 'ID produk tidak valid' });
            }
            const product = await db.collection('products').findOne({ id: Number(productId) });
            if (!product) return res.status(404).json({ error: 'Produk tidak ditemukan' });
            const lines = String(entries || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
            if (!lines.length || lines.length > 100 || lines.some(line => line.length > 2000)) {
                return res.status(400).json({ error: 'Masukkan 1–100 akun, satu akun per baris, maksimal 2000 karakter per baris.' });
            }
            const now = new Date();
            const normalizedProductId = Number(product.id);
            const documents = lines.map(credentials => ({
                productId: normalizedProductId,
                productName: product.name,
                credentials,
                status: 'available',
                createdAt: now,
                updatedAt: now
            }));
            const result = await db.collection('digital_accounts').insertMany(documents);
            await auditAction(db, req, 'add_digital_accounts', { target: `product:${product.id}`, detail: { count: result.insertedCount } });
            return res.status(201).json({ success: true, inserted: result.insertedCount });
        }

        if (action === 'deleteDigitalAccount') {
            const objectId = toObjectId(req.body.accountId);
            if (!objectId) return res.status(400).json({ error: 'ID akun tidak valid' });
            const result = await db.collection('digital_accounts').deleteOne({ _id: objectId, status: 'available' });
            if (result.deletedCount !== 1) {
                return res.status(409).json({ error: 'Akun tidak ditemukan atau sudah terhubung ke pesanan.' });
            }
            await auditAction(db, req, 'delete_digital_account', { target: req.body.accountId });
            return res.status(200).json({ success: true });
        }

        if (action === 'assignDigitalAccounts') {
            const { transactionId, accountIds = [] } = req.body;
            const order = await db.collection('transactions').findOne({ transactionId });
            if (!order) return res.status(404).json({ error: 'Pesanan tidak ditemukan' });
            if (['cancelled', 'rejected', 'expired'].includes(order.status)) {
                return res.status(409).json({ error: 'Pesanan tidak aktif. Pilihan akun tidak dapat diubah.' });
            }
            if (order.digitalDelivery?.status === 'sent') {
                return res.status(409).json({ error: 'Akun sudah ditandai terkirim dan tidak dapat diganti melalui panel.' });
            }
            const ids = [...new Set(accountIds.map(toObjectId).filter(Boolean))];
            const quantity = getOrderQuantity(order);
            if (ids.length !== quantity) {
                return res.status(400).json({ error: `Pilih tepat ${quantity} akun untuk pesanan ini.` });
            }
            if (ids.length !== accountIds.length) {
                return res.status(400).json({ error: 'Terdapat ID akun yang tidak valid atau duplikat.' });
            }
            const accounts = await withTransaction(db, async session => {
                const normalizedProductId = Number(order.productId);
                const claimableFilter = {
                    _id: { $in: ids },
                    $and: [
                        { $or: [{ productId: normalizedProductId }, { productId: String(normalizedProductId) }] },
                        { $or: [{ status: 'available' }, { transactionId, status: { $ne: 'sent' } }] }
                    ]
                };
                const claim = await db.collection('digital_accounts').updateMany(
                    claimableFilter,
                    {
                        $set: {
                            status: order.status === 'completed' || order.status === 'paid' ? 'assigned' : 'reserved',
                            transactionId,
                            reservedAt: new Date(),
                            updatedAt: new Date()
                        }
                    },
                    { session }
                );
                if (claim.matchedCount !== quantity) throw new Error('ACCOUNTS_UNAVAILABLE');

                const previousIds = order.digitalDelivery?.accountIds || [];
                const removedIds = previousIds.filter(id => !ids.some(selectedId => selectedId.equals(id)));
                if (removedIds.length) {
                    await db.collection('digital_accounts').updateMany(
                        { _id: { $in: removedIds }, transactionId, status: { $ne: 'sent' } },
                        {
                            $set: { status: 'available', updatedAt: new Date() },
                            $unset: { transactionId: '', reservedAt: '', assignedAt: '' }
                        },
                        { session }
                    );
                }
                const accountStatus = order.status === 'completed' || order.status === 'paid' ? 'assigned' : 'reserved';
                const saved = await db.collection('transactions').updateOne(
                    { _id: order._id, status: order.status },
                    { $set: { digitalDelivery: { accountIds: ids, status: accountStatus, method: 'manual_whatsapp' }, updatedAt: new Date() } },
                    { session }
                );
                if (saved.modifiedCount !== 1) throw new Error('ORDER_CONCURRENT_UPDATE');
                return db.collection('digital_accounts').find({ _id: { $in: ids }, transactionId }, { session }).toArray();
            });
            await auditAction(db, req, 'assign_digital_accounts', { target: transactionId, detail: { accountIds: accountIds.map(String) } });
            return res.status(200).json({ success: true, accounts });
        }

        if (action === 'markDigitalDeliverySent') {
            const { transactionId } = req.body;
            const order = await db.collection('transactions').findOne({ transactionId });
            if (!order) return res.status(404).json({ error: 'Pesanan tidak ditemukan' });
            if (order.status !== 'completed' && order.status !== 'paid') {
                return res.status(409).json({ error: 'Setujui pembayaran terlebih dahulu.' });
            }
            const ids = order.digitalDelivery?.accountIds || [];
            if (ids.length !== getOrderQuantity(order)) {
                return res.status(409).json({ error: 'Pilih akun digital untuk pesanan ini terlebih dahulu.' });
            }
            await withTransaction(db, async session => {
                const accounts = await db.collection('digital_accounts').updateMany(
                    { _id: { $in: ids }, transactionId, status: { $in: ['assigned', 'sent'] } },
                    { $set: { status: 'sent', sentAt: new Date(), updatedAt: new Date() } },
                    { session }
                );
                if (accounts.matchedCount !== ids.length) throw new Error('ORDER_ACCOUNTS_CHANGED');
                const result = await db.collection('transactions').updateOne(
                    { _id: order._id, status: order.status },
                    { $set: { 'digitalDelivery.status': 'sent', 'digitalDelivery.sentAt': new Date(), updatedAt: new Date() } },
                    { session }
                );
                if (result.modifiedCount !== 1) throw new Error('ORDER_CONCURRENT_UPDATE');
            });
            await auditAction(db, req, 'mark_digital_delivery_sent', { target: transactionId });
            return res.status(200).json({ success: true });
        }

        // ================================================================
        // 3. KATEGORI
        // ================================================================
        if (action === 'categories') {
            const categories = await db.collection('categories').find({}).sort({ order: 1, name: 1 }).toArray();
            return res.status(200).json(categories);
        }

        if (action === 'addCategory') {
            const { category } = req.body;
            if (!category || !category.name) {
                return res.status(400).json({ error: 'Nama kategori wajib diisi' });
            }
            // Nama kategori dipakai sebagai kunci penghubung ke produk,
            // jadi simpan tanpa spasi/garis agar cocok dengan slug produk.
            const cleanName = String(category.name || '').trim().toLowerCase().replace(/\s+/g, '');
            const existing = await db.collection('categories').findOne({ name: cleanName });
            if (existing) {
                return res.status(400).json({ error: 'Kategori sudah ada' });
            }
            const result = await db.collection('categories').insertOne({
                ...category,
                name: cleanName,
                image: normalizeCategoryImage(category.image),
                order: Number.isFinite(Number(category.order)) ? Number(category.order) : 1e9,
                createdAt: new Date().toISOString()
            });
            await auditAction(db, req, 'add_category', { target: cleanName });
            return res.status(200).json({ success: true, id: result.insertedId });
        }

        if (action === 'editCategory') {
            const { category } = req.body;
            if (!category || !category.oldName) {
                return res.status(400).json({ error: 'oldName kategori wajib diisi' });
            }
            const { oldName, ...updateData } = category;
            if (updateData.image !== undefined) {
                updateData.image = normalizeCategoryImage(updateData.image);
            }
            if (updateData.name !== undefined) {
                updateData.name = String(updateData.name || '').trim().toLowerCase().replace(/\s+/g, '');
                if (!updateData.name) {
                    delete updateData.name;
                }
            }
            const result = await db.collection('categories').updateOne(
                { name: oldName },
                { $set: { ...updateData, updatedAt: new Date().toISOString() } }
            );
            if (result.matchedCount === 0) {
                return res.status(404).json({ error: 'Kategori tidak ditemukan' });
            }
            // Produk menyimpan nama kategori, jadi ikut pindah saat kategori diganti nama.
            if (updateData.name && updateData.name !== oldName) {
                await db.collection('products').updateMany(
                    { category: oldName },
                    { $set: { category: updateData.name } }
                );
            }
            await auditAction(db, req, 'edit_category', { target: oldName, detail: updateData });
            return res.status(200).json({ success: true });
        }

        if (action === 'deleteCategory') {
            const { category } = req.body;
            if (!category || !category.name) {
                return res.status(400).json({ error: 'Nama kategori wajib diisi' });
            }
            const result = await db.collection('categories').deleteOne({ name: category.name });
            if (result.deletedCount === 0) {
                return res.status(404).json({ error: 'Kategori tidak ditemukan' });
            }
            await auditAction(db, req, 'delete_category', { target: category.name });
            return res.status(200).json({ success: true });
        }

        // ================================================================
        // 4. PENGATURAN (SETTINGS)
        // ================================================================
        if (action === 'getSettings') {
            let settings = await db.collection('settings').findOne({ _id: 'global' });
            if (!settings) {
                // Default settings
                settings = {
                    _id: 'global',
                    siteName: 'LekszyStore',
                    supportEmail: 'support@lekszystore.com',
                    maintenanceMode: false,
                    botToken: '',
                    adminId: '',
                    notifEnabled: true
                };
                await db.collection('settings').insertOne(settings);
            }
            return res.status(200).json(settings);
        }

        if (action === 'saveSettings') {
            const { siteName, supportEmail, maintenanceMode } = req.body;
            const result = await db.collection('settings').updateOne(
                { _id: 'global' },
                {
                    $set: {
                        siteName: siteName || 'LekszyStore',
                        supportEmail: supportEmail || 'support@lekszystore.com',
                        maintenanceMode: maintenanceMode === true,
                        updatedAt: new Date().toISOString()
                    }
                },
                { upsert: true }
            );
            await auditAction(db, req, 'save_settings', { detail: { siteName, supportEmail, maintenanceMode } });
            return res.status(200).json({ success: true });
        }

        if (action === 'saveAdminPhoto') {
            const photo = normalizeCategoryImage(req.body.photo);
            if (req.body.photo && !photo) {
                return res.status(400).json({ error: 'Foto tidak valid (JPG/PNG/WebP maks 1,5MB)' });
            }
            if (req.method !== 'POST') {
                return res.status(405).json({ error: 'Method not allowed' });
            }
            await db.collection('settings').updateOne(
                { _id: 'global' },
                { $set: { adminPhoto: photo, updatedAt: new Date().toISOString() } },
                { upsert: true }
            );
            await auditAction(db, req, 'save_admin_photo', { detail: { changed: Boolean(photo) } });
            return res.status(200).json({ success: true, photo });
        }

        if (action === 'auditLogs') {
            const limit = Math.min(Math.max(Number((req.method === 'GET' ? req.query : req.body).limit) || 50, 1), 200);
            const logs = await db.collection('audit_logs')
                .find({}, { projection: { action: 1, actor: 1, target: 1, detail: 1, ip: 1, createdAt: 1 } })
                .sort({ createdAt: -1 })
                .limit(limit)
                .toArray();
            return res.status(200).json(logs.map(log => ({
                id: String(log._id),
                action: log.action || '',
                actor: log.actor || '',
                target: log.target ?? null,
                detail: log.detail ?? null,
                ip: log.ip || '',
                createdAt: log.createdAt || null
            })));
        }

        if (action === 'saveBotSettings') {
            const { botToken, adminId, notifEnabled } = req.body;
            const result = await db.collection('settings').updateOne(
                { _id: 'global' },
                {
                    $set: {
                        botToken: botToken || '',
                        adminId: adminId || '',
                        notifEnabled: notifEnabled === true,
                        updatedAt: new Date().toISOString()
                    }
                },
                { upsert: true }
            );
            await auditAction(db, req, 'save_bot_settings', { detail: { adminId, notifEnabled } });
            return res.status(200).json({ success: true });
        }

        // ================================================================
        // 5. PENGUMUMAN (ANNOUNCEMENTS) - FITUR BARU
        // ================================================================
        // Durasi auto-scroll slide pengumuman di beranda.
        if (action === 'getAnnouncementSettings') {
            const settings = await db.collection('settings').findOne({ _id: 'announcements' });
            const seconds = Number(settings?.slideIntervalSeconds);
            return res.status(200).json({
                slideIntervalSeconds: Number.isFinite(seconds) && seconds >= 2 && seconds <= 60 ? seconds : 6
            });
        }

        if (action === 'saveAnnouncementSettings') {
            const seconds = Math.round(Number(req.body.slideIntervalSeconds));
            if (!Number.isFinite(seconds) || seconds < 2 || seconds > 60) {
                return res.status(400).json({ error: 'Durasi slide harus 2 sampai 60 detik' });
            }
            await db.collection('settings').updateOne(
                { _id: 'announcements' },
                { $set: { slideIntervalSeconds: seconds, updatedAt: new Date().toISOString() } },
                { upsert: true }
            );
            await auditAction(db, req, 'save_announcement_settings', { target: `${seconds}s` });
            return res.status(200).json({ success: true, slideIntervalSeconds: seconds });
        }

        if (action === 'getAnnouncements') {
            const announcements = await db.collection('announcements')
                .find({})
                .sort({ order: 1, createdAt: -1 })
                .toArray();
            return res.status(200).json(announcements);
        }

        if (action === 'addAnnouncement') {            const { title, content, isActive, image } = req.body;
            if (!title || !content) {
                return res.status(400).json({ error: 'Judul dan konten wajib diisi' });
            }
            const activeValue = isActive === true;
            const result = await db.collection('announcements').insertOne({
                title: title.trim(),
                content: content.trim(),
                isActive: activeValue,
                active: activeValue,
                image: image ? String(image).trim() : '',
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
            });
            await auditAction(db, req, 'add_announcement', { target: title });
            return res.status(200).json({ success: true, id: result.insertedId });
        }

        if (action === 'editAnnouncement') {
            const { id, title, content, isActive, image } = req.body;
            if (!id) {
                return res.status(400).json({ error: 'ID pengumuman wajib diisi' });
            }
            const objectId = toObjectId(id);
            if (!objectId) {
                return res.status(400).json({ error: 'ID tidak valid' });
            }

            const updateData = {
                updatedAt: new Date().toISOString()
            };
            if (title !== undefined) updateData.title = title.trim();
            if (content !== undefined) updateData.content = content.trim();
            if (image !== undefined) updateData.image = String(image).trim();
            if (isActive !== undefined) {
                const activeValue = isActive === true;
                updateData.isActive = activeValue;
                updateData.active = activeValue;
            }

            const result = await db.collection('announcements').updateOne(
                { _id: objectId },
                { $set: updateData }
            );

            if (result.matchedCount === 0) {
                return res.status(404).json({ error: 'Pengumuman tidak ditemukan' });
            }
            await auditAction(db, req, 'edit_announcement', { target: id, detail: updateData });
            return res.status(200).json({ success: true });
        }

        if (action === 'deleteAnnouncement') {
            const { id } = req.body;
            if (!id) {
                return res.status(400).json({ error: 'ID pengumuman wajib diisi' });
            }
            const objectId = toObjectId(id);
            if (!objectId) {
                return res.status(400).json({ error: 'ID tidak valid' });
            }

            const result = await db.collection('announcements').deleteOne({ _id: objectId });
            if (result.deletedCount === 0) {
                return res.status(404).json({ error: 'Pengumuman tidak ditemukan' });
            }
            await auditAction(db, req, 'delete_announcement', { target: id });
            return res.status(200).json({ success: true });
        }

        // ================================================================
        // 5B. KLAIM GARANSI (WARRANTY CLAIMS)
        // ================================================================
        if (action === 'warrantyClaims') {
            const claims = await db.collection('warranty_claims')
                .find({})
                .sort({ createdAt: -1 })
                .limit(500)
                .toArray();
            return res.status(200).json(claims);
        }

        if (action === 'updateWarranty') {
            const { claimId, status, note = '' } = req.body;
            const allowedStatuses = ['open', 'processing', 'resolved', 'rejected'];
            if (!claimId || !allowedStatuses.includes(status)) {
                return res.status(400).json({ error: 'ID klaim atau status tidak valid' });
            }
            const objectId = toObjectId(claimId);
            if (!objectId) return res.status(400).json({ error: 'ID klaim tidak valid' });
            const result = await db.collection('warranty_claims').updateOne(
                { _id: objectId },
                {
                    $set: {
                        status,
                        adminNote: String(note || '').trim().slice(0, 500),
                        updatedAt: new Date()
                    }
                }
            );
            if (result.matchedCount === 0) {
                return res.status(404).json({ error: 'Klaim tidak ditemukan' });
            }
            await auditAction(db, req, 'update_warranty', { target: claimId, detail: { status, note } });
            return res.status(200).json({ success: true, status });
        }

        if (action === 'deleteWarranty') {
            const { claimId } = req.body;
            const objectId = toObjectId(claimId);
            if (!objectId) return res.status(400).json({ error: 'ID klaim tidak valid' });
            const result = await db.collection('warranty_claims').deleteOne({ _id: objectId });
            if (result.deletedCount === 0) {
                return res.status(404).json({ error: 'Klaim tidak ditemukan' });
            }
            await auditAction(db, req, 'delete_warranty', { target: claimId });
            return res.status(200).json({ success: true });
        }

        // ================================================================
        // 5C. TESTIMONI (REVIEWS)
        // ================================================================
        if (action === 'reviews') {
            const reviews = await db.collection('reviews')
                .find({})
                .sort({ createdAt: -1 })
                .limit(300)
                .toArray();
            return res.status(200).json(reviews);
        }

        if (action === 'updateReview') {
            const { reviewId, status } = req.body;
            const allowedStatuses = ['approved', 'rejected', 'pending'];
            if (!reviewId || !allowedStatuses.includes(status)) {
                return res.status(400).json({ error: 'ID testimoni atau status tidak valid' });
            }
            const objectId = toObjectId(reviewId);
            if (!objectId) return res.status(400).json({ error: 'ID testimoni tidak valid' });
            const result = await db.collection('reviews').updateOne(
                { _id: objectId },
                { $set: { status, updatedAt: new Date() } }
            );
            if (result.matchedCount === 0) {
                return res.status(404).json({ error: 'Testimoni tidak ditemukan' });
            }
            await auditAction(db, req, 'update_review', { target: reviewId, detail: { status } });
            return res.status(200).json({ success: true, status });
        }

        if (action === 'deleteReview') {
            const { reviewId } = req.body;
            const objectId = toObjectId(reviewId);
            if (!objectId) return res.status(400).json({ error: 'ID testimoni tidak valid' });
            const result = await db.collection('reviews').deleteOne({ _id: objectId });
            if (result.deletedCount === 0) {
                return res.status(404).json({ error: 'Testimoni tidak ditemukan' });
            }
            await auditAction(db, req, 'delete_review', { target: reviewId });
            return res.status(200).json({ success: true });
        }

        // ================================================================
        // 6. ACTION TIDAK DIKENAL
        // ================================================================
        return res.status(400).json({ error: `Action "${action}" tidak dikenali` });

    } catch (error) {
        console.error('Error in admin API:', error);
        if (['ORDER_CONCURRENT_UPDATE', 'ORDER_ACCOUNTS_CHANGED', 'ACCOUNTS_UNAVAILABLE'].includes(error.message)) {
            return res.status(409).json({ error: 'Data pesanan atau akun baru saja berubah. Muat ulang lalu coba lagi.' });
        }
        return res.status(500).json({ error: 'Internal server error', details: error.message });
    }
}
