export function publicProduct(product) {
    return {
        id: product.id,
        name: product.name,
        category: product.category || '',
        image: product.image || '/gambar/placeholder.png',
        price: Number(product.price) || 0,
        stock: Math.max(0, Number(product.stock) || 0),
        hot: product.hot === true,
        order: Number(product.order) || 0,
        createdAt: product.createdAt || null
    };
}

export async function allocateProductId(db) {
    const collection = db.collection('products');
    await collection.createIndex({ id: 1 }, { unique: true }).catch(() => {});

    for (let attempt = 0; attempt < 5; attempt += 1) {
        const counter = await db.collection('counters').findOneAndUpdate(
            { _id: 'product_id' },
            { $inc: { value: 1 } },
            { upsert: true, returnDocument: 'after' }
        );
        const candidate = counter.value ?? counter.lastErrorObject?.value;
        const collision = await collection.findOne({ id: candidate });
        if (!collision) return candidate;
    }
    throw new Error('Gagal membuat ID produk, silakan coba lagi.');
}
