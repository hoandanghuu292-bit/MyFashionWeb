const sql = require('mssql');

// Config matches server.js
const config = {
    user: 'sa',
    password: '123456',
    server: '127.0.0.1',
    database: 'FashionShop',
    options: { encrypt: false, trustServerCertificate: true }
};

const SEED_DATA = {
    'Nam': ['Áo Thun', 'Áo Sơ Mi', 'Áo Khoác', 'Quần Jeans', 'Quần Short', 'Quần Âu'],
    'Nữ': ['Đầm', 'Chân Váy', 'Áo Kiểu', 'Áo Thun Nữ', 'Quần Tây Nữ'],
    'Trẻ Em': ['Áo Bé Trai', 'Váy Bé Gái', 'Đồ Bộ'],
    'Phụ Kiện': ['Mũ', 'Túi Xách', 'Ví', 'Thắt Lưng']
};

async function seed() {
    try {
        console.log("🔌 Connecting to Database...");
        let pool = await sql.connect(config);
        console.log("✅ Connected!");

        for (const [category, subCategories] of Object.entries(SEED_DATA)) {
            for (const sub of subCategories) {
                console.log(`📦 Seeding ${category} - ${sub}...`);

                for (let i = 1; i <= 3; i++) {
                    const price = (Math.floor(Math.random() * 20) + 5) * 50000; // 250k - 1tr250
                    const costPrice = Math.floor(price * 0.6);
                    const name = `${sub} ${category} Mẫu Mới ${i}`;
                    // Random Image 
                    const imgText = encodeURIComponent(`${sub} ${i}`);
                    const mainImg = `https://placehold.co/600x800/EFEFEF/333?text=${imgText}`;

                    // Insert Product
                    // Note: Description column assumed to exist. If fails, remove it.
                    // Using output inserted.ProductID to get ID
                    const insertProd = await pool.request()
                        .input('Name', sql.NVarChar, name)
                        .input('Price', sql.Decimal(18, 2), price)
                        .input('CostPrice', sql.Decimal(18, 2), costPrice)
                        .input('Category', sql.NVarChar, category)
                        .input('SubCategory', sql.NVarChar, sub)
                        .input('ImageURL', sql.NVarChar, mainImg)
                        .input('Quantity', sql.Int, 100)
                        .input('Desc', sql.NVarChar, `Mô tả chi tiết cho sản phẩm ${name}. Chất liệu cao cấp, thoáng mát.`)
                        .query(`
                            INSERT INTO Products (Name, Price, CostPrice, Category, SubCategory, ImageURL, Quantity, Description)
                            OUTPUT INSERTED.ProductID
                            VALUES (@Name, @Price, @CostPrice, @Category, @SubCategory, @ImageURL, @Quantity, @Desc)
                        `);

                    const productID = insertProd.recordset[0].ProductID;

                    // 2. Insert Variants (Default S, M, L, XL)
                    const sizes = ['S', 'M', 'L', 'XL'];
                    for (const s of sizes) {
                        await pool.request()
                            .input('PID', sql.Int, productID)
                            .input('Size', sql.NVarChar, s)
                            .input('Color', sql.NVarChar, 'Đen') // Basic color
                            .query(`INSERT INTO ProductVariants (ProductID, Size, Stock, Color) VALUES (@PID, @Size, 50, @Color)`);
                    }

                    // 3. Insert Extra Images (Min 4 total inclusive of main, so insert 3-4 extras)
                    // Insert Main Image into ProductImages too? Usually yes for gallery.
                    await pool.request()
                        .input('PID', sql.Int, productID)
                        .input('URL', sql.NVarChar, mainImg)
                        .query(`INSERT INTO ProductImages (ProductID, ImageURL) VALUES (@PID, @URL)`);

                    for (let j = 1; j <= 3; j++) {
                        const extraImg = `https://placehold.co/600x800/EFEFEF/333?text=${encodeURIComponent(sub + ' ' + i + '.' + j)}`;
                        await pool.request()
                            .input('PID', sql.Int, productID)
                            .input('URL', sql.NVarChar, extraImg)
                            .query(`INSERT INTO ProductImages (ProductID, ImageURL) VALUES (@PID, @URL)`);
                    }
                }
            }
        }

        console.log("✨ Seeding Completed Successfully!");
        process.exit(0);

    } catch (err) {
        console.error("❌ Error Seeding Data:", err);
        process.exit(1);
    }
}

seed();
