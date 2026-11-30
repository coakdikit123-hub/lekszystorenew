import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/test-initialization';

import checkout from '../api/checkout.js';
import paymentProof from '../api/payment-proof.js';
import orderStatus from '../api/order-status.js';
import publicProducts from '../api/products.js';
import publicCategoriesHandler from '../api/categories.js';
import admin from '../api/admin.js';
import reviews from '../api/reviews.js';
import orderHistory from '../api/order-history.js';
import restock from '../api/restock.js';
import { allocateProductId, publicProduct } from '../lib/products.js';
import { normalizeWhatsapp, releaseOrderReservation } from '../lib/orders.js';

let server;
let client;
let db;

before(async () => {
    server = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
    client = new MongoClient(server.getUri());
    await client.connect();
    db = client.db('lekszystore_test');
    process.env.MONGODB_URI = server.getUri();
    process.env.DB_NAME = 'lekszystore_test';
    process.env.ADMIN_API_TOKEN = 'test-admin-token';
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.ADMIN_ID;
    await db.collection('products').insertOne({
        _id: '507f1f77bcf86cd799439011', id: 1, name: 'Produk Uji', price: 50000,
        cost: 20000, stock: 2, category: 'uji', image: '/test.png', secret: 'tidak publik'
    });
    await db.collection('categories').insertOne({ name: 'uji', order: 0 });
});

after(async () => {
    await client?.close();
    await server?.stop();
});

function response() {
    return {
        statusCode: 200,
        headers: {},
        setHeader(name, value) { this.headers[name] = value; },
        status(code) { this.statusCode = code; return this; },
        json(value) { this.body = value; return this; },
        end(value) { this.body = value; return this; }
    };
}

async function request(handler, method, body = {}, query = {}, adminRequest = false, headers = {}) {
    const res = response();
    await handler({
        method, body, query,
        headers: adminRequest ? { authorization: 'Bearer test-admin-token' } : { ...headers },
        socket: { remoteAddress: '127.0.0.1' }
    }, res);
    return res;
}

const customer = { name: 'Pembeli Uji', email: 'pembeli@example.com', phone: '081234567890' };
const orderTokens = new Map();
let transactionId;

test('produk publik tidak membocorkan modal maupun field privat', async () => {
    const result = await request(publicProducts, 'GET');
    assert.equal(result.statusCode, 200);
    assert.equal(result.body[0].cost, undefined);
    assert.equal(result.body[0].secret, undefined);
    assert.equal(result.body[0].price, 50000);
    assert.equal(publicProduct({ id: 2, price: 1000 }).stock, 0);
});

test('checkout memakai harga database dan mengembalikan hasil sama saat diulang', async () => {
    const body = { productId: 1, quantity: 1, transactionId: '#LS-TEST-001', customer, total: 1 };
    const first = await request(checkout, 'POST', body);
    assert.equal(first.statusCode, 201);
    assert.equal(first.body.total, 50000);
    assert.equal(first.body.status, 'awaiting_payment');
    transactionId = first.body.transactionId;
    orderTokens.set(transactionId, first.body.accessToken);
    assert.ok(first.body.accessToken);
    const wrongToken = await request(checkout, 'POST', { ...body, accessToken: 'wrong' });
    assert.equal(wrongToken.statusCode, 409);
    const second = await request(checkout, 'POST', { ...body, accessToken: first.body.accessToken });
    assert.equal(second.statusCode, 200);
    assert.equal(second.body.duplicate, true);
    assert.equal((await db.collection('products').findOne({ id: 1 })).stock, 1);
    assert.equal(await db.collection('transactions').countDocuments(), 1);
    assert.equal((await db.collection('transactions').findOne()).totalAmount, 50000);
});

test('bukti valid hanya diterima untuk pesanan dan WhatsApp yang cocok', async () => {
    const wrong = await request(paymentProof, 'POST', {
        transactionId, phone: '089999999999', mimeType: 'image/png', data: 'invalid'
    });
    assert.equal(wrong.statusCode, 400);
    const image = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from('bukti-uji')]);
    const uploaded = await request(paymentProof, 'POST', {
        transactionId, phone: customer.phone, accessToken: orderTokens.get(transactionId), mimeType: 'image/png', data: image.toString('base64')
    });
    assert.equal(uploaded.statusCode, 200);
    const forbidden = await request(orderStatus, 'POST', { transactionId, phone: customer.phone });
    assert.equal(forbidden.statusCode, 404);
    const status = await request(orderStatus, 'POST', { transactionId, phone: customer.phone, accessToken: orderTokens.get(transactionId) });
    assert.equal(status.body.order.status, 'pending');
    assert.equal(status.body.order.paymentProofUploaded, true);
    assert.equal(status.body.order.deliveryMethod.includes('manual'), true);
    assert.equal(JSON.stringify(status.body).includes('bukti-uji'), false);
});

test('pembatalan mengembalikan stok hanya sekali dan tidak dihitung penjualan', async () => {
    const first = await request(admin, 'POST', { action: 'updateOrder', transactionId, status: 'cancelled' }, {}, true);
    assert.equal(first.statusCode, 200);
    const repeated = await request(admin, 'POST', { action: 'updateOrder', transactionId, status: 'cancelled' }, {}, true);
    assert.equal(repeated.statusCode, 200);
    assert.equal((await db.collection('products').findOne({ id: 1 })).stock, 2);
    assert.equal((await db.collection('stats').findOne({ key: 'total_sold' }))?.value || 0, 0);
    const order = await db.collection('transactions').findOne({ transactionId });
    const restoredAgain = await releaseOrderReservation(db, order);
    assert.equal(restoredAgain, false);
    assert.equal((await db.collection('products').findOne({ id: 1 })).stock, 2);
});

test('pesanan disetujui hanya menambah penjualan sekali', async () => {
    const checkoutResult = await request(checkout, 'POST', {
        productId: 1, transactionId: '#LS-TEST-002', customer
    });
    transactionId = checkoutResult.body.transactionId;
    orderTokens.set(transactionId, checkoutResult.body.accessToken);
    for (let count = 0; count < 2; count += 1) {
        const result = await request(admin, 'POST', { action: 'updateOrder', transactionId, status: 'completed' }, {}, true);
        assert.equal(result.statusCode, 200);
    }
    assert.equal((await db.collection('stats').findOne({ key: 'total_sold' })).value, 1);
    const cancellation = await request(admin, 'POST', { action: 'updateOrder', transactionId, status: 'cancelled' }, {}, true);
    assert.equal(cancellation.statusCode, 409);
});

test('ID produk unik saat beberapa penambahan dilakukan bersamaan', async () => {
    const ids = await Promise.all(Array.from({ length: 10 }, () => allocateProductId(db)));
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(ids.every(id => Number.isSafeInteger(id) && id >= 2));
});

test('akun yang sama tidak dapat dialokasikan ke dua pesanan', async () => {
    await db.collection('products').insertOne({ id: 100, name: 'Produk Akun Uji', price: 10000, cost: 1000, stock: 2 });
    const account = { productId: 100, productName: 'Produk Akun Uji', credentials: 'akun-uji|rahasia', status: 'available' };
    const inserted = await db.collection('digital_accounts').insertOne(account);
    const first = await request(checkout, 'POST', { productId: 100, transactionId: '#LS-TEST-003', customer });
    transactionId = first.body.transactionId;
    orderTokens.set(transactionId, first.body.accessToken);
    const secondId = '#LS-TEST-004';
    const second = await request(checkout, 'POST', { productId: 100, transactionId: secondId, customer });
    assert.equal(second.statusCode, 201);

    const assignments = await Promise.all([
        request(admin, 'POST', { action: 'assignDigitalAccounts', transactionId, accountIds: [inserted.insertedId.toString()] }, {}, true),
        request(admin, 'POST', { action: 'assignDigitalAccounts', transactionId: secondId, accountIds: [inserted.insertedId.toString()] }, {}, true)
    ]);
    assert.equal(assignments.filter(result => result.statusCode === 200).length, 1);
    assert.equal(assignments.filter(result => result.statusCode === 409).length, 1);
    const accountAfter = await db.collection('digital_accounts').findOne({ _id: inserted.insertedId });
    const assignedOrder = await db.collection('transactions').findOne({ transactionId: accountAfter.transactionId });
    assert.deepEqual(assignedOrder.digitalDelivery.accountIds.map(String), [String(inserted.insertedId)]);

    const winner = accountAfter.transactionId;
    await request(admin, 'POST', { action: 'updateOrder', transactionId: winner, status: 'completed' }, {}, true);
    const marked = await request(admin, 'POST', { action: 'markDigitalDeliverySent', transactionId: winner }, {}, true);
    assert.equal(marked.statusCode, 200);
    assert.equal((await db.collection('digital_accounts').findOne({ _id: inserted.insertedId })).status, 'sent');
    const reassignment = await request(admin, 'POST', { action: 'assignDigitalAccounts', transactionId: winner, accountIds: [inserted.insertedId.toString()] }, {}, true);
    assert.equal(reassignment.statusCode, 409);
});

test('bukti tidak dapat diunggah setelah pesanan dibatalkan', async () => {
    await db.collection('products').insertOne({ id: 101, name: 'Produk Pembatalan Uji', price: 10000, cost: 1000, stock: 1 });
    const result = await request(checkout, 'POST', { productId: 101, transactionId: '#LS-TEST-005', customer });
    assert.equal(result.statusCode, 201);
    const cancelled = await request(admin, 'POST', { action: 'updateOrder', transactionId: result.body.transactionId, status: 'cancelled' }, {}, true);
    assert.equal(cancelled.statusCode, 200);
    const image = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from('bukti-terlambat')]);
    const proof = await request(paymentProof, 'POST', {
        transactionId: result.body.transactionId, phone: customer.phone, accessToken: result.body.accessToken,
        mimeType: 'image/png', data: image.toString('base64')
    });
    assert.equal(proof.statusCode, 409);
    const status = await request(orderStatus, 'POST', {
        transactionId: result.body.transactionId, phone: customer.phone, accessToken: result.body.accessToken
    });
    assert.equal(status.body.order.status, 'cancelled');
    assert.equal(status.body.order.paymentProofUploaded, false);
});

test('normalisasi WhatsApp menerima format lokal dan internasional', () => {
    assert.equal(normalizeWhatsapp('0812-3456-7890'), '6281234567890');
    assert.equal(normalizeWhatsapp('+62 812 3456 7890'), '6281234567890');
});

test('akun digital dengan productId lama (string) tetap muncul saat dikirim', async () => {
    await db.collection('products').insertOne({ id: 999, name: 'Produk Lama Uji', price: 5000, cost: 500, stock: 3 });
    await db.collection('digital_accounts').insertOne({ productId: '999', productName: 'Produk Lama Uji', credentials: 'lama|pass', status: 'available' });
    const list = await request(admin, 'GET', {}, { action: 'digitalAccounts', productId: '999' }, true);
    assert.equal(list.statusCode, 200);
    assert.equal(list.body.length, 1);
    assert.equal(list.body[0].credentials, 'lama|pass');
});

test('kategori menyimpan gambar unggahan lokal dan menolak format tidak valid', async () => {
    const image = `data:image/png;base64,${Buffer.from('kategori-uji').toString('base64')}`;
    const added = await request(admin, 'POST', {
        action: 'addCategory', category: { name: 'kategori-uji', icon: 'category', image }
    }, {}, true);
    assert.equal(added.statusCode, 200);
    const stored = await db.collection('categories').findOne({ name: 'kategori-uji' });
    assert.equal(stored.image, image);

    const invalid = await request(admin, 'POST', {
        action: 'editCategory', category: { oldName: 'kategori-uji', name: 'kategori-uji', image: 'javascript:alert(1)' }
    }, {}, true);
    assert.equal(invalid.statusCode, 200);
    assert.equal((await db.collection('categories').findOne({ name: 'kategori-uji' })).image, '');
});

test('admin dapat mengubah urutan produk dan kategori', async () => {
    const a = await request(admin, 'POST', { action: 'add', product: { name: 'Urut A', category: 'uji', price: 1000, stock: 1 } }, {}, true);
    const b = await request(admin, 'POST', { action: 'add', product: { name: 'Urut B', category: 'uji', price: 2000, stock: 1 } }, {}, true);
    assert.equal(a.statusCode, 200);
    assert.equal(b.statusCode, 200);

    const moved = await request(admin, 'POST', { action: 'reorder', kind: 'products', ids: [b.body.id, a.body.id] }, {}, true);
    assert.equal(moved.statusCode, 200);
    assert.equal((await db.collection('products').findOne({ id: b.body.id })).order, 0);
    assert.equal((await db.collection('products').findOne({ id: a.body.id })).order, 1);

    const list = await request(admin, 'POST', { action: 'list' }, {}, true);
    const ids = list.body.map(p => p.id);
    assert.ok(ids.indexOf(b.body.id) < ids.indexOf(a.body.id));

    await request(admin, 'POST', { action: 'addCategory', category: { name: 'urut-x' } }, {}, true);
    await request(admin, 'POST', { action: 'addCategory', category: { name: 'urut-y' } }, {}, true);
    const catMoved = await request(admin, 'POST', { action: 'reorder', kind: 'categories', ids: ['urut-y', 'urut-x'] }, {}, true);
    assert.equal(catMoved.statusCode, 200);
    assert.equal((await db.collection('categories').findOne({ name: 'urut-y' })).order, 0);
});

test('admin dapat mengubah urutan pengumuman', async () => {
    const first = await request(admin, 'POST', { action: 'addAnnouncement', title: 'Urut Satu', content: 'isi satu', isActive: true }, {}, true);
    const second = await request(admin, 'POST', { action: 'addAnnouncement', title: 'Urut Dua', content: 'isi dua', isActive: true }, {}, true);
    assert.equal(first.statusCode, 200);
    assert.equal(second.statusCode, 200);

    const ids = [String(second.body.id), String(first.body.id)];
    const moved = await request(admin, 'POST', { action: 'reorder', kind: 'announcements', ids }, {}, true);
    assert.equal(moved.statusCode, 200);

    const list = await request(admin, 'POST', { action: 'getAnnouncements' }, {}, true);
    assert.deepEqual(list.body.slice(0, 2).map(a => a.title), ['Urut Dua', 'Urut Satu']);
});

test('admin dapat mengatur durasi slide pengumuman', async () => {
    const saved = await request(admin, 'POST', { action: 'saveAnnouncementSettings', slideIntervalSeconds: 9 }, {}, true);
    assert.equal(saved.statusCode, 200);
    const read = await request(admin, 'POST', { action: 'getAnnouncementSettings' }, {}, true);
    assert.equal(read.body.slideIntervalSeconds, 9);
    const invalid = await request(admin, 'POST', { action: 'saveAnnouncementSettings', slideIntervalSeconds: 1 }, {}, true);
    assert.equal(invalid.statusCode, 400);
});

test('admin dapat mengganti foto dan membaca audit log', async () => {
    const photo = `data:image/webp;base64,${Buffer.from('foto-admin').toString('base64')}`;
    const saved = await request(admin, 'POST', { action: 'saveAdminPhoto', photo }, {}, true);
    assert.equal(saved.statusCode, 200);
    assert.equal(saved.body.photo, photo);
    const settings = await request(admin, 'POST', { action: 'getSettings' }, {}, true);
    assert.equal(settings.body.adminPhoto, photo);

    const invalid = await request(admin, 'POST', { action: 'saveAdminPhoto', photo: 'bukan-gambar' }, {}, true);
    assert.equal(invalid.statusCode, 400);

    const logs = await request(admin, 'POST', { action: 'auditLogs', limit: 5 }, {}, true);
    assert.equal(logs.statusCode, 200);
    assert.ok(Array.isArray(logs.body));
    assert.ok(logs.body.some(log => log.action === 'save_admin_photo'));
    // Panel admin menarik log lewat GET (?action=auditLogs&limit=50); aksi baca harus menerima GET juga.
    const logsGet = await request(admin, 'GET', {}, { action: 'auditLogs', limit: 5 }, true);
    assert.equal(logsGet.statusCode, 200);
    assert.ok(Array.isArray(logsGet.body));
});

test('kategori baru tanpa gambar tetap terhubung ke produk walau nama berbeda spasi', async () => {
    const image = `data:image/webp;base64,${Buffer.from('kategori-baru').toString('base64')}`;
    const added = await request(admin, 'POST', { action: 'addCategory', category: { name: 'Baru Keren', image } }, {}, true);
    assert.equal(added.statusCode, 200);
    const stored = await db.collection('categories').findOne({ name: 'barukeren' });
    assert.ok(stored, 'nama kategori harus tanpa spasi');

    const product = await request(admin, 'POST', { action: 'add', product: { name: 'Produk Baru', category: 'barukeren', price: 1000, stock: 1 } }, {}, true);
    assert.equal(product.statusCode, 200);
    const saved = await db.collection('products').findOne({ id: product.body.id });
    assert.equal(saved.image, '');

    const list = await request(publicProducts, 'GET');
    const row = list.body.find(p => p.id === product.body.id);
    assert.equal(row.category, 'barukeren');

    const publicCategories = await request(publicCategoriesHandler, 'GET');
    const cat = publicCategories.body.find(c => c.name === 'barukeren');
    assert.equal(cat.image, image);

    // Ganti nama kategori harus ikut memindahkan produk.
    const renamed = await request(admin, 'POST', { action: 'editCategory', category: { oldName: 'barukeren', name: 'baru super' } }, {}, true);
    assert.equal(renamed.statusCode, 200);
    assert.equal((await db.collection('products').findOne({ id: product.body.id })).category, 'barusuper');
});

test('kategori di-hide ikut menyembunyikan produknya di toko', async () => {
    // Produk 1 & kategori 'uji' ada sejak setup. Sembunyikan 'uji'.
    const hide = await request(admin, 'POST', { action: 'editCategory', category: { oldName: 'uji', hidden: true } }, {}, true);
    assert.equal(hide.statusCode, 200);

    const list = await request(publicProducts, 'GET');
    assert.ok(!list.body.some(p => p.id === 1), 'produk kategori hidden tidak boleh tampil');

    const publicCategories = await request(publicCategoriesHandler, 'GET');
    assert.ok(!publicCategories.body.some(c => c.name === 'uji'), 'kategori hidden tidak boleh tampil');

    // Tampilkan kembali.
    const show = await request(admin, 'POST', { action: 'editCategory', category: { oldName: 'uji', hidden: false } }, {}, true);
    assert.equal(show.statusCode, 200);
    assert.ok((await request(publicProducts, 'GET')).body.some(p => p.id === 1));
});

test('testimoni hanya untuk pesanan selesai dan tampil setelah disetujui admin', async () => {
    const pending = await request(checkout, 'POST', {
        productId: 1, transactionId: '#LS-TEST-REV', customer
    });
    assert.equal(pending.statusCode, 201);

    const early = await request(reviews, 'POST', {
        transactionId: '#LS-TEST-REV', phone: customer.phone, accessToken: pending.body.accessToken,
        rating: 5, message: 'Pesanan belum selesai.'
    });
    assert.equal(early.statusCode, 400);

    const completedId = '#LS-TEST-002';
    const accessToken = orderTokens.get(completedId);
    assert.ok(accessToken);

    const wrongToken = await request(reviews, 'POST', {
        transactionId: completedId, phone: customer.phone, accessToken: 'token-salah',
        rating: 5, message: 'Token salah.'
    });
    assert.equal(wrongToken.statusCode, 404);

    // Tanpa token browser (mis. dibuka dari perangkat lain) tetap bisa,
    // selama ID transaksi dan WhatsApp cocok serta pesanan sudah selesai.
    const submitted = await request(reviews, 'POST', {
        transactionId: completedId.replace('#', ''), phone: customer.phone,
        rating: 5, message: 'Pelayanan cepat dan akun aman.'
    });
    assert.equal(submitted.statusCode, 201);

    const duplicate = await request(reviews, 'POST', {
        transactionId: completedId, phone: customer.phone, accessToken,
        rating: 4, message: 'Kirim dua kali.'
    });
    assert.equal(duplicate.statusCode, 409);

    const beforeApprove = await request(reviews, 'GET');
    assert.equal(beforeApprove.body.total, 0);

    const pendingList = await request(admin, 'POST', { action: 'reviews' }, {}, true);
    assert.equal(pendingList.statusCode, 200);
    const review = pendingList.body.find(item => item.transactionId === completedId);
    assert.ok(review);
    assert.equal(review.status, 'pending');

    const approved = await request(admin, 'POST', {
        action: 'updateReview', reviewId: String(review._id), status: 'approved'
    }, {}, true);
    assert.equal(approved.statusCode, 200);

    const publicList = await request(reviews, 'GET');
    assert.equal(publicList.body.total, 1);
    assert.equal(publicList.body.average, 5);
    assert.equal(publicList.body.reviews[0].customerName, 'Pembeli U.');
    assert.equal(publicList.body.reviews[0].message, 'Pelayanan cepat dan akun aman.');
    assert.equal(JSON.stringify(publicList.body).includes(customer.phone), false);

    const status = await request(orderStatus, 'POST', {
        transactionId: completedId, phone: customer.phone, accessToken
    });
    assert.equal(status.body.order.hasReview, true);
});

test('riwayat pesanan hanya tampil untuk pemilik token akses', async () => {
    await db.collection('products').updateOne({ id: 1 }, { $set: { stock: 20 } });
    const created = await request(checkout, 'POST', { productId: 1, quantity: 1, customer });
    assert.equal(created.statusCode, 201);
    const id = created.body.transactionId;

    const withoutToken = await request(orderHistory, 'POST', { email: customer.email, tokens: {} });
    assert.equal(withoutToken.statusCode, 200);
    assert.equal(withoutToken.body.orders.length, 0);

    const wrongToken = await request(orderHistory, 'POST', {
        email: customer.email, tokens: { [id]: 'bukan-token' }
    });
    assert.deepEqual(wrongToken.body.orders, []);
    assert.deepEqual(wrongToken.body.unmatched, [id]);

    const wrongEmail = await request(orderHistory, 'POST', {
        email: 'orang-lain@example.com', tokens: { [id]: created.body.accessToken }
    });
    assert.deepEqual(wrongEmail.body.orders, []);

    const byPhone = await request(orderHistory, 'POST', {
        email: 'orang-lain@example.com', phone: customer.phone, tokens: { [id]: created.body.accessToken }
    });
    assert.equal(byPhone.body.orders.length, 1);
    assert.equal(byPhone.body.orders[0].transactionId, id);
    assert.equal(JSON.stringify(byPhone.body).includes('bukan-token'), false);

    const resumed = await request(orderHistory, 'POST', {
        email: customer.email, tokens: { [id]: created.body.accessToken }
    });
    assert.equal(resumed.body.orders[0].status, 'awaiting_payment');
    assert.equal(resumed.body.orders[0].hasReview, false);
});

test('pengumuman restock tampil di popup tanpa email atau nomor WhatsApp', async () => {
    await db.collection('products').updateOne({ id: 1 }, { $set: { stock: 0 } });
    await db.collection('products').updateOne({ id: 2 }, { $set: { stock: 0 } });

    const empty = await request(restock, 'POST', { productIds: [] });
    assert.equal(empty.statusCode, 200);
    assert.deepEqual(empty.body.products, []);

    const notYet = await request(restock, 'POST', { productIds: [1, 2] });
    assert.deepEqual(notYet.body.products, []);

    await db.collection('products').updateOne({ id: 1 }, { $set: { stock: 3 } });
    const shown = await request(restock, 'POST', { productIds: [1, 2] });
    assert.equal(shown.statusCode, 200);
    assert.equal(shown.body.products.length, 1);
    assert.equal(shown.body.products[0].id, 1);
    assert.equal(shown.body.products[0].stock, 3);
    // Tidak ada data pribadi sama sekali di respons.
    assert.equal(JSON.stringify(shown.body).includes('@'), false);

    const junk = await request(restock, 'POST', { productIds: ['abc', -1, 1.5, '2'] });
    assert.deepEqual(junk.body.products, []);

    assert.equal((await request(restock, 'GET')).statusCode, 405);
    await db.collection('products').updateOne({ id: 1 }, { $set: { stock: 1 } });
    await db.collection('products').updateOne({ id: 2 }, { $set: { stock: 1 } });
});
