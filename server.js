const express = require('express');
const sql = require('mssql');
const bcrypt = require('bcrypt');
const fs = require('fs');
const path = require('path');
const cors = require('cors');
const crypto = require('crypto'); // Built-in node module

const app = express();
app.use(express.json({ limit: '200mb' }));
app.use(express.urlencoded({ limit: '200mb', extended: true }));
app.use(cors());
app.use(express.static(__dirname));

// Tạo thư mục uploads nếu chưa có
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir);

// Cấu hình SQL
const config = {
    user: 'sa',
    password: '123456',
    server: '127.0.0.1',
    database: 'FashionShop',
    options: { encrypt: false, trustServerCertificate: true }
};

// --- ACTIVE USERS TRACKING (Simple In-Memory) ---
const activeUsers = new Map(); // Key: IP or UserID, Value: Timestamp
const ACTIVE_TIMEOUT = 5 * 60 * 1000; // 5 minutes

// Middleware to track activity
app.use((req, res, next) => {
    // Get IP or UserID (if logged in header exists)
    const key = req.headers['x-user-id'] || req.ip; 
    activeUsers.set(key, Date.now());
    next();
});

// Helper to count active users
function getOnlineUserCount() {
    const now = Date.now();
    let count = 0;
    for (const [key, timestamp] of activeUsers.entries()) {
        if (now - timestamp > ACTIVE_TIMEOUT) {
            activeUsers.delete(key);
        } else {
            count++;
        }
    }
    return count;
}

// API Endpoint for Admin
app.get('/api/admin/online-users', (req, res) => {
    const count = getOnlineUserCount();
    res.json({ success: true, count: count });
});

// --- INIT DATABASE TABLES (AUTO CREATE IF NOT EXIST) ---
async function initDB() {
    try {
        let pool = await sql.connect(config);

        // 1. Table Vouchers
        await pool.request().query(`
            IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='Vouchers' and xtype='U')
            CREATE TABLE Vouchers (
                Code VARCHAR(50) PRIMARY KEY,
                Type VARCHAR(20) CHECK (Type IN ('percent', 'fixed')),
                Value DECIMAL(18, 2),
                MinOrder DECIMAL(18, 2) DEFAULT 0,
                Quantity INT DEFAULT 100,
                ExpiryDate DATETIME
            )
        `);
        console.log("✅ Database initialized (Vouchers table checked)");

        // 1.1 Table ProductVariants (SKU - Quản lý tồn kho theo Size + Color)
        await pool.request().query(`
            IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='ProductVariants' and xtype='U')
            CREATE TABLE ProductVariants (
                VariantID INT IDENTITY(1,1) PRIMARY KEY,
                ProductID INT,
                Size NVARCHAR(50),
                Stock INT DEFAULT 0,
                Color NVARCHAR(50) DEFAULT N'Đen',
                FOREIGN KEY (ProductID) REFERENCES Products(ProductID) ON DELETE CASCADE
            )
        `);
        console.log("✅ Database initialized (ProductVariants table checked)");

        // 1.2 Table ProductImages (Gallery)
        await pool.request().query(`
            IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='ProductImages' and xtype='U')
            CREATE TABLE ProductImages (
                ImageID INT IDENTITY(1,1) PRIMARY KEY,
                ProductID INT,
                ImageURL NVARCHAR(MAX),
                FOREIGN KEY (ProductID) REFERENCES Products(ProductID) ON DELETE CASCADE
            )
        `);
        console.log("✅ Database initialized (ProductImages table checked)");

        // 1.3 Table PasswordResets
        await pool.request().query(`
            IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='PasswordResets' and xtype='U')
            CREATE TABLE PasswordResets (
                ResetID INT IDENTITY(1,1) PRIMARY KEY,
                Email VARCHAR(255) NOT NULL,
                Token VARCHAR(255) NOT NULL,
                ExpiryDate DATETIME NOT NULL,
                CreatedAt DATETIME DEFAULT GETDATE()
            )
        `);

        // 1.4 Table SystemSettings (Cấu hình)
        await pool.request().query(`
            IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='SystemSettings' and xtype='U')
            CREATE TABLE SystemSettings (
                [Key] VARCHAR(50) PRIMARY KEY,
                [Value] NVARCHAR(MAX),
                [Type] VARCHAR(20) -- text, image, video
            )
        `);
        // Seed default settings if empty
        const configCheck = await pool.request().query("SELECT COUNT(*) as count FROM SystemSettings");
        if (configCheck.recordset[0].count === 0) {
            await pool.request().query(`
                INSERT INTO SystemSettings ([Key], [Value], [Type]) VALUES 
                ('LogoText', 'CK', 'text'),
                ('LogoSubText', 'CCMK STORE', 'text'),
                ('LogoImage', '', 'image'),
                ('BannerUrl', 'https://image.uniqlo.com/UQ/ST3/eu/imagesother/2025/homepage/11-nov/holiday/pc-l1-holiday-2025.mp4', 'video')
            `);
            console.log("✅ Seeded default System Settings");
        }

        // --- MIGRATE DATA: Update ProductImages for old products ---
        await pool.request().query(`
            INSERT INTO ProductImages (ProductID, ImageURL)
            SELECT ProductID, ImageURL FROM Products p
            WHERE NOT EXISTS (SELECT 1 FROM ProductImages pi WHERE pi.ProductID = p.ProductID)
            AND ImageURL IS NOT NULL
        `);

        // --- MIGRATE DATA: Nếu SP cũ chưa có Variant, tự tạo Variant mặc định ---
        // Lấy tất cả SP chưa có trong bảng Variants
        const missingVariants = await pool.request().query(`
            SELECT p.ProductID, p.Quantity, p.Category, p.SubCategory 
            FROM Products p 
            LEFT JOIN ProductVariants pv ON p.ProductID = pv.ProductID 
            WHERE pv.VariantID IS NULL
        `);

        if (missingVariants.recordset.length > 0) {
            console.log(`⚠️ Found ${missingVariants.recordset.length} products without variants. Migrating...`);
            for (const p of missingVariants.recordset) {
                // Logic tạo size mặc định dựa trên loại (Copy từ frontend logic)
                let sizes = ['S', 'M', 'L', 'XL'];
                const sub = (p.SubCategory || '').toLowerCase();
                if (sub.includes('giày')) sizes = ['39', '40', '41', '42'];
                else if (sub.includes('mũ') || sub.includes('túi') || sub.includes('ví')) sizes = ['FreeSize'];

                // Chia đều kho cho các size
                const stockPerSize = Math.floor(p.Quantity / sizes.length);
                const remainder = p.Quantity % sizes.length;

                // FIX: Nếu Quantity = 0, vẫn phải tạo ít nhất 1 variant (0 stock) để đánh dấu đã migrate
                if (p.Quantity <= 0) {
                    await pool.request()
                        .input('pid', sql.Int, p.ProductID)
                        .input('size', sql.NVarChar, sizes[0] || 'FreeSize')
                        .input('stock', sql.Int, 0)
                        .query("INSERT INTO ProductVariants (ProductID, Size, Stock) VALUES (@pid, @size, @stock)");
                } else {
                    for (let i = 0; i < sizes.length; i++) {
                        let qty = stockPerSize;
                        if (i === 0) qty += remainder; // Size đầu tiên nhận phần lẻ

                        // Insert nếu > 0
                        if (qty > 0) {
                            await pool.request()
                                .input('pid', sql.Int, p.ProductID)
                                .input('size', sql.NVarChar, sizes[i])
                                .input('stock', sql.Int, qty)
                                .query("INSERT INTO ProductVariants (ProductID, Size, Stock) VALUES (@pid, @size, @stock)");
                        }
                    }
                }
            }
            console.log("✅ Migration Variants Completed!");
        }

        // 2. SEED DATA (Nếu chưa có dữ liệu thì thêm mẫu)
        const check = await pool.request().query("SELECT COUNT(*) as count FROM Vouchers");

        if (check.recordset[0].count === 0) {
            console.log("⚠️ Table Vouchers is empty. Seeding data...");
            await pool.request().query(`
                INSERT INTO Vouchers (Code, Type, Value, MinOrder, Quantity, ExpiryDate) VALUES 
                ('WELCOME', 'percent', 10, 0, 100, DATEADD(year, 1, GETDATE())),
                ('FASHION50', 'fixed', 50000, 200000, 50, DATEADD(month, 6, GETDATE())),
                ('VIPCODE', 'percent', 20, 1000000, 10, DATEADD(year, 1, GETDATE()))
            `);
            console.log("✅ Seed data inserted!");
        }

        // 3. MIGRATION: Add IsLocked column to Users if not exists
        try {
            await pool.request().query("ALTER TABLE Users ADD IsLocked BIT DEFAULT 0");
            console.log("✅ IsLocked column added to Users table.");
        } catch (err) {
            // Ignore if column already exists
        }

        // 4. MIGRATION: Add ShippingFee column to Orders if not exists
        try {
            await pool.request().query("ALTER TABLE Orders ADD ShippingFee DECIMAL(18, 2) DEFAULT 0");
            console.log("✅ ShippingFee column added to Orders table.");
        } catch (err) { }

        // 5. MIGRATION: Add VoucherCode column to Orders
        try {
            await pool.request().query("ALTER TABLE Orders ADD VoucherCode VARCHAR(50) NULL");
            console.log("✅ VoucherCode column added to Orders table.");
        } catch (err) { }

        // 6. MIGRATION: Add ShippingAddress column to Orders and migrate data
        try {
            await pool.request().query("ALTER TABLE Orders ADD ShippingAddress NVARCHAR(MAX) NULL");
            console.log("✅ ShippingAddress column added to Orders table.");
            // Migrate old Address data if ShippingAddress is empty
            await pool.request().query("UPDATE Orders SET ShippingAddress = Address WHERE ShippingAddress IS NULL AND Address IS NOT NULL");
            console.log("✅ Migrated data from Address to ShippingAddress.");
        } catch (err) { }

        // 7. DATA CLEANUP: Remove Dummy Data
        try {
            console.log("🧹 Starting Data Cleanup...");

            // Remove 'yyyy', 'iiii' users or dummy emails
            await pool.request().query(`
                DELETE FROM Users WHERE Email LIKE '123@gmail.com%' OR FullName LIKE 'yyyy%' OR FullName LIKE 'iiii%' OR FullName LIKE 'fgh%'
            `);

            // Normalize Phone Numbers (Remove dots, spaces) in Orders
            await pool.request().query(`
                UPDATE Orders SET Phone = REPLACE(REPLACE(Phone, '.', ''), ' ', '') WHERE Phone LIKE '%.%' OR Phone LIKE '% %'
            `);
            // Normalize Phone Numbers in Users
            await pool.request().query(`
                UPDATE Users SET Phone = REPLACE(REPLACE(Phone, '.', ''), ' ', '') WHERE Phone LIKE '%.%' OR Phone LIKE '% %'
            `);

            // Sanitize Product Prices (If absurdly high > 100M and not reasonable, maybe reset or flag? For now, we leave them but logs)
            // Or assume User wants to manually fix specific logic errors.
            // "Base Price" 22,222 but "Selling Price" 99,999,999 -> This looks like specific bad rows. 
            // Query to fix: IF Price > 90000000 AND CostPrice < 100000 SET Price = CostPrice * 1.5
            await pool.request().query(`
                UPDATE Products SET Price = CostPrice * 1.2 WHERE Price > 50000000 AND CostPrice < 1000000
            `);

            console.log("✅ Data Cleanup Completed.");
        } catch (err) { console.error("⚠️ Data Cleanup Error:", err.message); }

        // 8. FIX ERROR: Force DROP Color column from Products table to fix GROUP BY 500 Error
        try {
            // 1. Drop Default Constraint if exists
            await pool.request().query(`
                DECLARE @ConstraintName nvarchar(200)
                SELECT @ConstraintName = Name FROM SYS.DEFAULT_CONSTRAINTS
                WHERE PARENT_OBJECT_ID = OBJECT_ID('Products')
                AND PARENT_COLUMN_ID = (SELECT column_id FROM sys.columns WHERE NAME = N'Color' AND object_id = OBJECT_ID(N'Products'))
                IF @ConstraintName IS NOT NULL EXEC('ALTER TABLE Products DROP CONSTRAINT ' + @ConstraintName)
            `);
            // 2. Drop Column
            await pool.request().query("ALTER TABLE Products DROP COLUMN Color");
            console.log("✅ FIX: Dropped Color column from Products to fix 500 Error.");
        } catch (err) {
            // Ignore if column/constraint doesn't exist
        }

        // 9. FIX MISSING COLOR COLUMN IN VARIANTS (Quan trọng)
        try {
            await pool.request().query(`
                IF NOT EXISTS (SELECT * FROM sys.columns WHERE Name = N'Color' AND Object_ID = Object_ID(N'ProductVariants'))
                BEGIN
                    ALTER TABLE ProductVariants ADD Color NVARCHAR(50) DEFAULT N'Đen';
                END
            `);
            console.log("✅ FIX: Verified/Added Color column to ProductVariants.");
        } catch (err) { console.log("⚠️ Variant Color fix warning:", err.message); }

        // 10. MIGRATION: ALLOW GUEST CHECKOUT (UserID NULLABLE in Orders)
        try {
            await pool.request().query("ALTER TABLE Orders ALTER COLUMN UserID INT NULL");
            console.log("✅ FIX: Altered Orders table to allow Guest Checkout (UserID NULL).");
        } catch (err) { console.log("⚠️ Guest Checkout migration warning:", err.message); }

    } catch (err) {
        console.error("❌ Init DB Error:", err);
    }
}
initDB();

// 0. API Đăng ký (Đã có Bcrypt)
app.post('/api/register', async (req, res) => {
    const { fullName, email, password } = req.body;
    try {
        const hashedPassword = await bcrypt.hash(password, 10); // Mã hóa mật khẩu
        let pool = await sql.connect(config);

        // Kiểm tra Email tồn tại
        const userCheck = await pool.request().input('email', sql.VarChar, email).query('SELECT UserID FROM Users WHERE Email = @email');
        if (userCheck.recordset.length > 0) return res.status(409).json({ success: false, message: "Email đã tồn tại." });

        // Lưu user mới (IsLocked default 0)
        const result = await pool.request()
            .input('fullName', sql.NVarChar, fullName)
            .input('email', sql.VarChar, email)
            .input('password', sql.VarChar, hashedPassword)
            .query(`INSERT INTO Users(FullName, Email, Password, IsLocked) OUTPUT INSERTED.* VALUES(@fullName, @email, @password, 0)`);

        res.json({ success: true, message: "Đăng ký thành công!", user: result.recordset[0] });
    } catch (err) { console.log(err); res.status(500).send('Lỗi Server khi đăng ký'); }
});

// 0.2 API Lấy danh sách khách hàng (Admin Customers)
app.get('/api/users', async (req, res) => {
    try {
        let pool = await sql.connect(config);

        // Query: Get Users + Count Orders + Sum TotalSpent
        // Left Join with Orders to include users with 0 orders
        // Filter out Admins if needed, or include all. Let's include all.
        const query = `
            SELECT 
                u.UserID, u.FullName, u.Email, u.Phone, u.Address, u.Role, u.IsLocked,
                COUNT(o.OrderID) AS TotalOrders,
                COALESCE(SUM(CASE WHEN o.Status NOT IN (N'Đã hủy', N'Trả hàng') THEN o.TotalAmount ELSE 0 END), 0) AS TotalSpent
            FROM Users u
            LEFT JOIN Orders o ON u.UserID = o.UserID
            GROUP BY u.UserID, u.FullName, u.Email, u.Phone, u.Address, u.Role, u.IsLocked
            ORDER BY u.UserID DESC
        `;

        const result = await pool.request().query(query);
        res.json(result.recordset);
    } catch (err) {
        console.log(err);
        res.status(500).json({ success: false, message: "Lỗi Server" });
    }
});

// 0.1 API Cập nhật tài khoản (User)
app.put('/api/users/:id', async (req, res) => {
    const userId = req.params.id;
    const { fullName, phone, address, password } = req.body;
    try {
        let pool = await sql.connect(config);

        let query = "UPDATE Users SET FullName = @fullName, Phone = @phone, Address = @address";

        // Check Lock
        const checkCtx = await pool.request().input('uid', sql.Int, userId).query("SELECT IsLocked FROM Users WHERE UserID = @uid");
        if (checkCtx.recordset.length > 0 && checkCtx.recordset[0].IsLocked) {
            return res.status(403).json({ success: false, message: "🚫 Tài khoản của bạn đã bị KHÓA!" });
        }

        const request = pool.request()
            .input('uid', sql.Int, userId)
            .input('fullName', sql.NVarChar, fullName)
            .input('phone', sql.VarChar, phone)
            .input('address', sql.NVarChar, address);

        // Nếu có đổi pass
        if (password && password.trim() !== "") {
            const hashedPassword = await bcrypt.hash(password, 10);
            query += ", Password = @password";
            request.input('password', sql.VarChar, hashedPassword);
        }

        query += " WHERE UserID = @uid";

        await request.query(query);

        // Lấy lại info mới để trả về
        const updatedUser = await pool.request().input('uid', sql.Int, userId).query("SELECT UserID, FullName, Email, Phone, Address, Role FROM Users WHERE UserID = @uid");

        res.json({ success: true, message: "Cập nhật thành công!", user: updatedUser.recordset[0] });
    } catch (err) {
        console.log(err);
        res.status(500).json({ success: false, message: "Lỗi Server: " + err.message });
    }
});

// 0.3 API: Khóa/Mở khóa tài khoản (Admin)
app.put('/api/users/:id/toggle-lock', async (req, res) => {
    const userId = req.params.id;
    try {
        let pool = await sql.connect(config);

        // Toggle IsLocked status
        // First get current status
        const current = await pool.request().input('uid', sql.Int, userId).query("SELECT IsLocked FROM Users WHERE UserID = @uid");
        if (current.recordset.length === 0) return res.status(404).json({ success: false, message: "User not found" });

        const newStatus = !current.recordset[0].IsLocked;

        await pool.request()
            .input('uid', sql.Int, userId)
            .input('locked', sql.Bit, newStatus)
            .query("UPDATE Users SET IsLocked = @locked WHERE UserID = @uid");

        res.json({ success: true, message: newStatus ? "Đã khóa tài khoản!" : "Đã mở khóa tài khoản!", isLocked: newStatus });
    } catch (err) {
        console.log(err);
        res.status(500).json({ success: false, message: "Lỗi Server" });
    }
});

// 1. API: Lấy sản phẩm
app.get('/api/products', async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 8;
        const offset = (page - 1) * limit;
        let pool = await sql.connect(config);

        let result = await pool.request()
            .input('offset', sql.Int, offset)
            .input('limit', sql.Int, limit)
            .query(`
            SELECT p.*, 
                   (SELECT TOP 1 Color FROM ProductVariants WHERE ProductID = p.ProductID) AS Color,
                   CAST(AVG(CAST(r.Rating AS DECIMAL(3, 2))) AS DECIMAL(3, 2)) AS AvgRating, 
                   COUNT(r.ReviewID) AS ReviewCount
            FROM Products p 
            LEFT JOIN Reviews r ON p.ProductID = r.ProductID
            GROUP BY 
                p.ProductID, p.Name, p.Price, p.CostPrice, p.ImageURL, 
                p.Description, p.Category, p.SubCategory, p.Quantity
            ORDER BY p.ProductID DESC
            OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY
        `);

        res.json(result.recordset);
    } catch (err) {
        console.log(err);
        res.status(500).json({ success: false, message: 'Lỗi Server' });
    }
});

// 1.1 API: Lấy thống kê sản phẩm (Social Proof Data)
app.get('/api/products/:id/stats', async (req, res) => {
    try {
        const productId = parseInt(req.params.id);
        let pool = await sql.connect(config);

        // Query: Get Rating, Review Count, Sold Count
        const statsQuery = `
            SELECT 
                -- Average Rating
                CAST(AVG(CAST(r.Rating AS DECIMAL(3, 2))) AS DECIMAL(3, 2)) AS AvgRating,
                -- Review Count
                COUNT(DISTINCT r.ReviewID) AS ReviewCount,
                -- Sold Count (from OrderDetails where order is completed)
                COALESCE(SUM(CASE 
                    WHEN o.Status IN (N'Đã giao', N'Hoàn thành') 
                    THEN od.Quantity 
                    ELSE 0 
                END), 0) AS SoldCount
            FROM Products p
            LEFT JOIN Reviews r ON p.ProductID = r.ProductID
            LEFT JOIN OrderDetails od ON p.ProductID = od.ProductID
            LEFT JOIN Orders o ON od.OrderID = o.OrderID
            WHERE p.ProductID = @pid
            GROUP BY p.ProductID
        `;

        const result = await pool.request()
            .input('pid', sql.Int, productId)
            .query(statsQuery);

        if (result.recordset.length === 0) {
            return res.json({
                avgRating: 0,
                reviewCount: 0,
                soldCount: 0
            });
        }

        const stats = result.recordset[0];
        res.json({
            avgRating: stats.AvgRating || 0,
            reviewCount: stats.ReviewCount || 0,
            soldCount: stats.SoldCount || 0
        });

    } catch (err) {
        console.log(err);
        res.status(500).json({ success: false, message: 'Lỗi Server' });
    }
});

// 2. API Đăng nhập (Đã bổ sung lấy cột Role)
app.post('/api/login', async (req, res) => {
    const { email, password } = req.body;
    // ... (rest of reset logic will be added below) ...

    // 18. API FORGOT PASSWORD
    app.post('/api/forgot-password', async (req, res) => {
        const { email } = req.body;
        try {
            let pool = await sql.connect(config);

            // 1. Check user exists
            const userCheck = await pool.request().input('e', sql.VarChar, email).query("SELECT UserID FROM Users WHERE Email = @e");
            if (userCheck.recordset.length === 0) {
                return res.status(404).json({ success: false, message: "Email chưa được đăng ký!" });
            }

            // 2. Generate Token
            const token = crypto.randomBytes(32).toString('hex');
            const expiry = new Date(Date.now() + 15 * 60 * 1000); // 15 mins from now

            // 3. Save to DB
            await pool.request()
                .input('email', sql.VarChar, email)
                .input('token', sql.VarChar, token)
                .input('expiry', sql.DateTime, expiry)
                .query("INSERT INTO PasswordResets (Email, Token, ExpiryDate) VALUES (@email, @token, @expiry)");

            // 4. Send Email (MOCK MODE)
            const resetLink = `http://127.0.0.1:5500/reset-password.html?token=${token}`; // Assuming Live Server port 5500 or just use relative if served by node
            // Better to check origin but for now hardcode or use simple relative if we served HTML from node.
            // User uses Live Server usually. Let's assume standard local file or localhost.

            console.log("==================================================");
            console.log("📧 [MOCK EMAIL] Gửi đến: " + email);
            console.log("🔗 LINK RESET PASS: " + resetLink);
            console.log("==================================================");

            res.json({ success: true, message: "Link khôi phục đã gửi vào email! (Check Terminal)" });

        } catch (err) { console.error(err); res.status(500).json({ success: false, message: "Lỗi Server" }); }
    });

    // 19. API RESET PASSWORD
    app.post('/api/reset-password', async (req, res) => {
        const { token, newPassword } = req.body;
        try {
            let pool = await sql.connect(config);

            // 1. Verify Token
            const check = await pool.request()
                .input('token', sql.VarChar, token)
                .query("SELECT * FROM PasswordResets WHERE Token = @token AND ExpiryDate > GETDATE()");

            if (check.recordset.length === 0) {
                return res.status(400).json({ success: false, message: "Link không hợp lệ hoặc đã hết hạn!" });
            }

            const email = check.recordset[0].Email;

            // 2. Hash New Password
            const hashed = await bcrypt.hash(newPassword, 10);

            // 3. Update User Password
            await pool.request()
                .input('pass', sql.VarChar, hashed)
                .input('email', sql.VarChar, email)
                .query("UPDATE Users SET Password = @pass WHERE Email = @email");

            // 4. Delete Token (Prevent reuse)
            await pool.request().input('token', sql.VarChar, token).query("DELETE FROM PasswordResets WHERE Token = @token");

            res.json({ success: true, message: "Đổi mật khẩu thành công! Vui lòng đăng nhập lại." });

        } catch (err) { console.error(err); res.status(500).json({ success: false, message: "Lỗi Server" }); }
    });
    try {
        let pool = await sql.connect(config);
        // SỬA Ở ĐÂY: Thêm cột Role vào câu lệnh SELECT
        let result = await pool.request()
            .input('email', sql.VarChar, email)
            .query('SELECT UserID, FullName, Email, Password, Role FROM Users WHERE Email = @email');

        const user = result.recordset[0];

        if (user && await bcrypt.compare(password, user.Password)) {
            // Check Lock
            if (user.Role !== 'Admin' && user.IsLocked) { // Admin never locked out via this check ideally, or check logic
                return res.status(403).json({ success: false, message: "🚫 Tài khoản của bạn đã bị KHÓA do vi phạm chính sách!" });
            }

            delete user.Password;
            res.json({ success: true, user: user });
        } else {
            res.status(401).json({ success: false, message: "Sai email hoặc mật khẩu!" });
        }
    } catch (err) { console.log(err); res.status(500).send('Lỗi Server'); }
});

// BEFORE Checkout -> Check Stock
app.post('/api/products/check-stock', async (req, res) => {
    const { items } = req.body; // [{ ProductID, quantity, size }]
    if (!items || !Array.isArray(items)) return res.status(400).json({ success: false, message: "Dữ liệu không hợp lệ" });

    try {
        let pool = await sql.connect(config);
        let outOfStock = [];

        for (const item of items) {
             // Validate Item
            if(!item.ProductID) {
               outOfStock.push({ name: "Sản phẩm lỗi (Vui lòng xóa khỏi giỏ)", available: 0, requested: 0, size: 'N/A' });
               continue;
            }

            // Check Variants table
            const sizing = item.size || 'FreeSize'; // Default if null

            // Check if variant exists and has stock
            const check = await pool.request()
                .input('pid', sql.Int, item.ProductID)
                .input('size', sql.NVarChar, sizing)
                .query(`
                    SELECT v.Stock, p.Name 
                    FROM ProductVariants v
                    JOIN Products p ON v.ProductID = p.ProductID
                    WHERE v.ProductID = @pid AND v.Size = @size
                `);

            if (check.recordset.length === 0) {
                // Try checking if it's a product without variants (legacy support?)
                // Or just fail. Our logic assumes variants exist for everything now.
                const pName = await pool.request().input('pid', sql.Int, item.ProductID).query("SELECT Name FROM Products WHERE ProductID = @pid");
                const name = pName.recordset[0] ? pName.recordset[0].Name : "Sản phẩm #" + item.ProductID;
                outOfStock.push({ name: name, available: 0, requested: item.quantity, size: sizing });
            } else {
                const stock = check.recordset[0].Stock;
                const name = check.recordset[0].Name;
                if (stock < item.quantity) {
                    outOfStock.push({ name: name, available: stock, requested: item.quantity, size: sizing });
                }
            }
        }

        if (outOfStock.length > 0) {
            return res.json({ success: false, message: "Một số sản phẩm không đủ hàng:", outOfStock });
        }

        res.json({ success: true });
    } catch (err) {
        console.error(err);
        res.status(500).json({ success: false, message: "Lỗi Server kiểm tra kho" });
    }
});

// [DEPRECATED] Old Checkout API removed to avoid conflict with the new one at line 2018
// app.post('/api/checkout', ...);

// 3.1 API Lịch sử đơn hàng (User)
app.get('/api/orders/history', async (req, res) => {
    try {
        const userId = req.query.userId;
        if (!userId) return res.status(400).json({ success: false, message: "Thiếu UserID" });

        let pool = await sql.connect(config);
        const result = await pool.request()
            .input('uid', sql.Int, userId)
            .query(`
                SELECT OrderID, OrderDate, TotalAmount, Status, Address, Phone 
                FROM Orders 
                WHERE UserID = @uid 
                ORDER BY OrderDate DESC
            `);

        res.json(result.recordset);
    } catch (err) {
        console.log(err);
        res.status(500).send('Lỗi Server');
    }
});


// 5. API Admin - Xem chi tiết đơn hàng
app.get('/api/orders/:id', async (req, res) => {
    const orderId = req.params.id;
    try {
        let pool = await sql.connect(config);
        let result = await pool.request().input('orderId', sql.Int, orderId).query(`
            SELECT p.Name, p.ImageURL, d.Quantity, d.Price, d.Size 
            FROM OrderDetails d JOIN Products p ON d.ProductID = p.ProductID WHERE d.OrderID = @orderId
        `);
        res.json(result.recordset);
    } catch (err) { res.status(500).send('Lỗi Server'); }
});

// 6. API Admin - Cập nhật trạng thái đơn
app.post('/api/orders/update', async (req, res) => {
    const { orderId, status } = req.body;
    try {
        let pool = await sql.connect(config);
        const transaction = new sql.Transaction(pool);
        await transaction.begin();

        try {
            // 1. Lấy trạng thái hiện tại
            const currentOrder = await transaction.request()
                .input('orderId', sql.Int, orderId)
                .query("SELECT Status FROM Orders WHERE OrderID = @orderId");

            if (currentOrder.recordset.length === 0) throw new Error("Đơn hàng không tồn tại");

            const oldStatus = currentOrder.recordset[0].Status;

            // 2. Logic hoàn kho
            const normStatus = status.normalize('NFC');
            const normOldStatus = oldStatus.normalize('NFC');

            const isCancelled = (normStatus === 'Đã hủy'.normalize('NFC') || normStatus === 'Trả hàng'.normalize('NFC'));
            const wasCancelled = (normOldStatus === 'Đã hủy'.normalize('NFC') || normOldStatus === 'Trả hàng'.normalize('NFC'));

            console.log(`[ORDER UPDATE] Order #${orderId}`);
            console.log(`- New Status: "${normStatus}"`);
            console.log(`- Old Status: "${normOldStatus}"`);
            console.log(`- Is Cancelled? ${isCancelled}`);
            console.log(`- Was Cancelled? ${wasCancelled}`);

            if (isCancelled && !wasCancelled) {
                console.log(`♻️ Đang hoàn kho cho đơn #${orderId}...`);

                // Lấy chi tiết đơn
                const details = await transaction.request()
                    .input('orderId', sql.Int, orderId)
                    .query("SELECT ProductID, Size, Quantity FROM OrderDetails WHERE OrderID = @orderId");

                for (const item of details.recordset) {
                    // Cộng lại vào Variant
                    await transaction.request()
                        .input('qty', sql.Int, item.Quantity)
                        .input('pid', sql.Int, item.ProductID)
                        .input('size', sql.NVarChar, item.Size)
                        .query("UPDATE ProductVariants SET Stock = Stock + @qty WHERE ProductID = @pid AND Size = @size");

                    // Cộng lại vào Tổng
                    await transaction.request()
                        .input('qty', sql.Int, item.Quantity)
                        .input('pid', sql.Int, item.ProductID)
                        .query("UPDATE Products SET Quantity = Quantity + @qty WHERE ProductID = @pid");
                }
            }

            // 3. Cập nhật trạng thái
            await transaction.request()
                .input('orderId', sql.Int, orderId)
                .input('status', sql.NVarChar, status)
                .query("UPDATE Orders SET Status = @status WHERE OrderID = @orderId");

            await transaction.commit();
            res.json({ success: true, message: isCancelled && !wasCancelled ? "Đã hủy đơn và hoàn kho!" : "Đã cập nhật trạng thái!" });

        } catch (err) {
            await transaction.rollback();
            throw err;
        }
    } catch (err) {
        console.log(err);
        res.status(500).json({ success: false, message: "Lỗi Server: " + err.message });
    }
});

// 7. API Admin - Thêm sản phẩm mới (CÓ QUANTITY + VALIDATION)
app.post('/api/products_legacy/add', async (req, res) => {
    console.log("📥 Nhận request thêm sản phẩm");

    const { name, price, costPrice, category, subCategory, description, quantity } = req.body;
    const imageInput = req.body.imageURL || req.body.imageUrl || null;

    // ✅ VALIDATION
    if (!name || price === undefined || costPrice === undefined || !category || !subCategory) {
        return res.status(400).json({ success: false, message: "Vui lòng điền đầy đủ thông tin (Tên, Giá, Giá gốc, Danh mục)" });
    }

    if (isNaN(price) || isNaN(costPrice) || price < 0 || costPrice < 0) {
        return res.status(400).json({ success: false, message: "Giá không hợp lệ (phải >= 0)" });
    }

    try {
        console.log("✅ Validation passed");

        let finalImageUrl = imageInput;

        // Handle base64 image upload
        if (typeof imageInput === 'string' && imageInput.startsWith('data:image/')) {
            console.log("✅ Phát hiện Base64, đang convert...");
            try {
                const base64Data = imageInput.replace(/^data:image\/\w+;base64,/, '');
                const fileName = `product_${Date.now()}.jpg`;
                const filePath = path.join(uploadsDir, fileName);

                console.log("💾 Lưu file vào:", filePath);
                fs.writeFileSync(filePath, Buffer.from(base64Data, 'base64'));
                console.log("✅ File lưu thành công:", fileName);

                finalImageUrl = `/uploads/${fileName}`;
            } catch (fileErr) {
                console.error("❌ Lỗi lưu file:", fileErr);
                return res.status(500).json({ success: false, message: "Lỗi lưu file ảnh: " + fileErr.message });
            }
        }

        console.log("💾 Đang lưu vào database...");
        let pool = await sql.connect(config);

        const result = await pool.request()
            .input('name', sql.NVarChar, name.trim())
            .input('price', sql.Decimal, parseFloat(price))
            .input('costPrice', sql.Decimal, parseFloat(costPrice))
            .input('category', sql.NVarChar, category.trim())
            .input('subCategory', sql.NVarChar, subCategory.trim())
            .input('imageUrl', sql.NVarChar, finalImageUrl || '')
            .input('description', sql.NVarChar, (description || '').trim())
            .input('quantity', sql.Int, Math.max(0, parseInt(quantity) || 0))
            .query(`
                INSERT INTO Products (Name, Price, CostPrice, Category, SubCategory, ImageURL, Description, Quantity) 
                OUTPUT INSERTED.ProductID
                VALUES (@name, @price, @costPrice, @category, @subCategory, @imageUrl, @description, @quantity)
            `);

        const newProductId = result.recordset[0].ProductID;
        console.log("✅ Thêm sản phẩm thành công! ID:", newProductId);
        res.json({ success: true, message: "✅ Thêm sản phẩm thành công!", productId: newProductId });
    } catch (err) {
        console.error("❌ ADD PRODUCT ERROR:", err && err.message ? err.message : err);
        res.status(500).json({ success: false, message: "Lỗi Server: " + (err && err.message ? err.message : 'Unknown error') });
    }
});

// 8. API Admin - Xóa sản phẩm (DELETE) - WITH VALIDATION
app.delete('/api/products/:id', async (req, res) => {
    const productId = req.params.id;

    if (!productId || isNaN(productId)) {
        return res.status(400).json({ success: false, message: "ID sản phẩm không hợp lệ" });
    }

    try {
        let pool = await sql.connect(config);

        // Kiểm tra sản phẩm có tồn tại không
        const checkRes = await pool.request()
            .input('productId', sql.Int, productId)
            .query('SELECT ProductID FROM Products WHERE ProductID = @productId');

        if (checkRes.recordset.length === 0) {
            return res.status(404).json({ success: false, message: "Sản phẩm không tồn tại" });
        }

        // Delete product
        await pool.request()
            .input('productId', sql.Int, productId)
            .query(`DELETE FROM Products WHERE ProductID = @productId`);

        res.json({ success: true, message: "Xóa sản phẩm thành công!" });
    } catch (err) {
        console.log("❌ DELETE PRODUCT ERROR:", err);
        res.status(500).json({ success: false, message: "Lỗi Server khi xóa sản phẩm: " + err.message });
    }
});

// 9. API Admin - Sửa sản phẩm (UPDATE + QUANTITY) - WITH VALIDATION
app.put('/api/products_legacy/:id', async (req, res) => {
    const productId = req.params.id;
    const { name, price, costPrice, category, subCategory, imageURL, description, quantity } = req.body;

    // ✅ Validation
    if (!productId || !name || price === undefined || costPrice === undefined || !category || !subCategory) {
        return res.status(400).json({ success: false, message: "Vui lòng điền đầy đủ thông tin (Tên, Giá, Giá gốc, Danh mục)" });
    }

    if (isNaN(price) || isNaN(costPrice) || price < 0 || costPrice < 0) {
        return res.status(400).json({ success: false, message: "Giá không hợp lệ" });
    }

    try {
        let pool = await sql.connect(config);

        // Kiểm tra sản phẩm có tồn tại không
        const checkRes = await pool.request()
            .input('productId', sql.Int, productId)
            .query('SELECT ProductID FROM Products WHERE ProductID = @productId');

        if (checkRes.recordset.length === 0) {
            return res.status(404).json({ success: false, message: "Sản phẩm không tồn tại" });
        }

        // Update product
        await pool.request()
            .input('productId', sql.Int, productId)
            .input('name', sql.NVarChar, name.trim())
            .input('price', sql.Decimal, parseFloat(price))
            .input('costPrice', sql.Decimal, parseFloat(costPrice))
            .input('category', sql.NVarChar, category.trim())
            .input('subCategory', sql.NVarChar, subCategory.trim())
            .input('imageUrl', sql.NVarChar, imageURL || '')
            .input('description', sql.NVarChar, description || '')
            .input('quantity', sql.Int, Math.max(0, parseInt(quantity) || 0))
            .query(`
                UPDATE Products 
                SET Name=@name, Price=@price, CostPrice=@costPrice, Category=@category, SubCategory=@subCategory, 
                    ImageURL=@imageUrl, Description=@description, Quantity=@quantity
                WHERE ProductID = @productId
            `);

        // UPDATE COLOR IN VARIANTS (IF PROVIDED)
        // Since we dropped Color from Products table, we update it in ProductVariants.
        // We assume all variants of a product have the same color for now, or updating 'all variants' color.
        if (req.body.color) {
            const color = req.body.color;
            await pool.request()
                .input('pid', sql.Int, productId)
                .input('color', sql.NVarChar, color)
                .query("UPDATE ProductVariants SET Color = @color WHERE ProductID = @pid");
        }


        res.json({ success: true, message: "Cập nhật sản phẩm thành công!" });
    } catch (err) {
        console.log("❌ UPDATE PRODUCT ERROR:", err);
        res.status(500).json({ success: false, message: "Lỗi Server khi sửa sản phẩm: " + err.message });
    }
});
// 10. API User - Gửi đánh giá (CÓ KIỂM TRA ĐÃ MUA HÀNG)
app.post('/api/reviews/submit', async (req, res) => {
    const { productId, userId, rating, comment } = req.body;

    if (!userId) return res.status(401).json({ success: false, message: "Bạn chưa đăng nhập!" });

    try {
        let pool = await sql.connect(config);

        // --- BƯỚC 1: KIỂM TRA XEM ĐÃ MUA VÀ NHẬN HÀNG CHƯA ---
        const checkBuy = await pool.request()
            .input('uid', sql.Int, userId)
            .input('pid', sql.Int, productId)
            .query(`
                SELECT TOP 1 o.OrderID 
                FROM Orders o
                JOIN OrderDetails d ON o.OrderID = d.OrderID
                WHERE o.UserID = @uid 
                  AND d.ProductID = @pid 
                  AND o.Status = N'Đã giao' 
            `);

        // Nếu không tìm thấy đơn hàng nào thỏa mãn
        if (checkBuy.recordset.length === 0) {
            return res.json({
                success: false,
                message: "🚫 Bạn phải mua và nhận hàng thành công sản phẩm này mới được đánh giá!"
            });
        }
        // -----------------------------------------------------

        // --- BƯỚC 2: LƯU ĐÁNH GIÁ ---
        await pool.request()
            .input('productId', sql.Int, productId)
            .input('userId', sql.Int, userId)
            .input('rating', sql.Int, rating)
            .input('comment', sql.NVarChar, comment)
            .query(`
                INSERT INTO Reviews (ProductID, UserID, Rating, Comment) 
                VALUES (@productId, @userId, @rating, @comment)
            `);

        res.json({ success: true, message: "✅ Cảm ơn bạn đã đánh giá!" });

    } catch (err) {
        console.log(err);
        res.status(500).send('Lỗi Server');
    }
});

// 11. API Admin - Thống kê Doanh thu & Lợi nhuận (MỚI TINH) - CÓ CHECK QUYỀN
app.get('/api/stats', async (req, res) => {
    try {
        // --- 1. CHECK ADMIN PERMISSION ---
        const userId = req.query.userId;
        let pool = await sql.connect(config);

        if (!userId) {
            // Nếu không có userId gửi lên, chặn luôn
            return res.status(401).json({ success: false, message: "Unauthorized: Missing User ID" });
        }

        // Check Role
        const userCheck = await pool.request()
            .input('uid', sql.Int, userId)
            .query('SELECT Role FROM Users WHERE UserID = @uid');

        if (userCheck.recordset.length === 0 || userCheck.recordset[0].Role !== 'Admin') {
            return res.status(403).json({ success: false, message: "Forbidden: Admin access only" });
        }

        // --- 2. GET STATS ---
        // Tính tổng doanh thu từ đơn hàng và Lợi nhuận (Giá bán - Giá gốc)
        let result = await pool.request().query(`
            SELECT 
                (SELECT ISNULL(SUM(TotalAmount), 0) FROM Orders) AS Revenue,
                (SELECT ISNULL(SUM((d.Price - p.CostPrice) * d.Quantity), 0)
                 FROM OrderDetails d
                 JOIN Products p ON d.ProductID = p.ProductID) AS Profit
        `);
        res.json(result.recordset[0]);
    } catch (err) {
        console.log(err);
        res.status(500).send('Lỗi Server');
    }
});
// 12. API User - Xem lịch sử đơn hàng cá nhân
app.get('/api/orders/user/:userId', async (req, res) => {
    const userId = req.params.userId;
    try {
        let pool = await sql.connect(config);
        let result = await pool.request()
            .input('userId', sql.Int, userId)
            .query(`
                SELECT * FROM Orders 
                WHERE UserID = @userId 
                ORDER BY OrderDate DESC
            `);
        res.json(result.recordset);
    } catch (err) {
        console.log(err);
        res.status(500).send('Lỗi Server');
    }
});
// 14. API Liên hệ (Contact)
app.post('/api/contact', (req, res) => {
    const { name, email, message } = req.body;

    // Ở đây bạn có thể viết lệnh INSERT vào SQL nếu muốn lưu lại
    console.log("📩 TIN NHẮN MỚI TỪ KHÁCH HÀNG:");
    console.log("Tên:", name);
    console.log("Email:", email);
    console.log("Nội dung:", message);
    console.log("--------------------------");

    res.json({ success: true, message: "Đã nhận tin nhắn" });
});
// 15. API Đổi mật khẩu
app.post('/api/change-password', async (req, res) => {
    const { userId, oldPass, newPass } = req.body;
    try {
        let pool = await sql.connect(config);

        // Lấy mật khẩu cũ ra so sánh
        let userRes = await pool.request().input('id', sql.Int, userId).query('SELECT Password FROM Users WHERE UserID = @id');
        const user = userRes.recordset[0];

        if (!user) return res.status(404).json({ success: false, message: "User không tồn tại" });

        // So sánh mật khẩu
        const isMatch = await bcrypt.compare(oldPass, user.Password);
        if (!isMatch) return res.json({ success: false, message: "Mật khẩu cũ không đúng!" });

        // Mã hóa mật khẩu mới
        const hashedNewPass = await bcrypt.hash(newPass, 10);

        // Cập nhật
        await pool.request()
            .input('id', sql.Int, userId)
            .input('pass', sql.VarChar, hashedNewPass)
            .query('UPDATE Users SET Password = @pass WHERE UserID = @id');

        res.json({ success: true, message: "Đổi mật khẩu thành công!" });

    } catch (err) { res.status(500).send('Lỗi Server'); }
});

// 16. API Xóa tài khoản vĩnh viễn
app.delete('/api/user/delete/:id', async (req, res) => {
    const userId = req.params.id;
    try {
        let pool = await sql.connect(config);
        const transaction = new sql.Transaction(pool);
        await transaction.begin();

        try {
            // 1. Xóa đánh giá của user này
            await new sql.Request(transaction).input('uid', sql.Int, userId).query("DELETE FROM Reviews WHERE UserID = @uid");

            // 2. Xóa chi tiết đơn hàng của user này (Phải tìm OrderID trước)
            await new sql.Request(transaction).input('uid', sql.Int, userId).query(`
                DELETE FROM OrderDetails WHERE OrderID IN (SELECT OrderID FROM Orders WHERE UserID = @uid)
            `);

            // 3. Xóa đơn hàng
            await new sql.Request(transaction).input('uid', sql.Int, userId).query("DELETE FROM Orders WHERE UserID = @uid");

            // 4. Cuối cùng mới xóa User
            await new sql.Request(transaction).input('uid', sql.Int, userId).query("DELETE FROM Users WHERE UserID = @uid");

            await transaction.commit();
            res.json({ success: true, message: "Đã xóa tài khoản vĩnh viễn!" });

        } catch (err) {
            await transaction.rollback();
            console.log(err);
            res.status(500).json({ success: false, message: "Lỗi khi xóa tài khoản" });
        }
    } catch (err) { res.status(500).send('Lỗi Server'); }
});
// 17. API Lấy danh sách đánh giá của 1 sản phẩm (FIX LỖI KHÔNG HIỆN)
app.get('/api/reviews/:id', async (req, res) => {
    const productId = req.params.id;
    try {
        let pool = await sql.connect(config);
        let result = await pool.request()
            .input('pid', sql.Int, productId)
            .query(`
                SELECT r.Rating, r.Comment, r.ReviewDate, u.FullName 
                FROM Reviews r
                JOIN Users u ON r.UserID = u.UserID
                WHERE r.ProductID = @pid
                ORDER BY r.ReviewDate DESC
            `);
        res.json(result.recordset);
    } catch (err) {
        res.status(500).send([]);
    }
});


// --- RETURNS SYSTEM ---

// API: User yêu cầu trả hàng
app.post('/api/returns/request', async (req, res) => {
    const { userId, orderId, reason } = req.body;
    try {
        let pool = await sql.connect(config);

        // Kiểm tra đơn hàng có tồn tại và đã giao không
        const orderCheck = await pool.request()
            .input('oid', sql.Int, orderId)
            .input('uid', sql.Int, userId)
            .query(`SELECT OrderID, Status FROM Orders WHERE OrderID = @oid AND UserID = @uid`);

        if (orderCheck.recordset.length === 0) {
            return res.json({ success: false, message: "Đơn hàng không tồn tại!" });
        }

        const order = orderCheck.recordset[0];
        if (order.Status !== 'Đã giao') {
            return res.json({ success: false, message: "Chỉ có thể trả hàng đã giao!" });
        }

        // Kiểm tra đã yêu cầu trả hàng trước đó chưa
        const existReturn = await pool.request()
            .input('oid', sql.Int, orderId)
            .query(`SELECT ReturnID FROM Returns WHERE OrderID = @oid`);

        if (existReturn.recordset.length > 0) {
            return res.json({ success: false, message: "Đơn hàng này đã được yêu cầu trả rồi!" });
        }

        // Lưu yêu cầu trả hàng
        await pool.request()
            .input('oid', sql.Int, orderId)
            .input('uid', sql.Int, userId)
            .input('reason', sql.NVarChar, reason)
            .query(`INSERT INTO Returns (OrderID, UserID, Reason, Status) VALUES (@oid, @uid, @reason, N'Chờ duyệt')`);

        res.json({ success: true, message: "✅ Yêu cầu trả hàng đã được gửi!" });

    } catch (err) {
        console.log(err);
        res.status(500).send('Lỗi Server');
    }
});

// API: Lấy lịch sử mua hàng (kèm trạng thái trả hàng)
app.get('/api/orders/history', async (req, res) => {
    const userId = req.query.userId;
    try {
        let pool = await sql.connect(config);
        let result = await pool.request()
            .input('uid', sql.Int, userId)
            .query(`
                SELECT o.OrderID, o.OrderDate, o.TotalAmount, o.Status, 
                       r.Status as ReturnStatus, r.Reason as ReturnReason
                FROM Orders o
                LEFT JOIN Returns r ON o.OrderID = r.OrderID
                WHERE o.UserID = @uid
                ORDER BY o.OrderDate DESC
            `);
        res.json(result.recordset);
    } catch (err) {
        console.log(err);
        res.status(500).send('Lỗi Server');
    }
});

// API: Admin - Lấy toàn bộ danh sách đơn hàng
app.get('/api/orders', async (req, res) => {
    try {
        let pool = await sql.connect(config);

        let result = await pool.request().query(`
            SELECT o.OrderID, o.OrderDate, o.TotalAmount, o.Status, o.PaymentMethod, 
                   o.ShippingAddress, o.Phone, o.ShippingFee, o.VoucherCode,
                   u.FullName, u.Email
            FROM Orders o
            JOIN Users u ON o.UserID = u.UserID
            ORDER BY o.OrderDate DESC
        `);

        res.json(result.recordset);
    } catch (err) {
        console.log(err);
        res.status(500).send('Lỗi Server');
    }
});

// API: Lấy danh sách trả hàng của user
app.get('/api/returns/user/:userId', async (req, res) => {
    const userId = req.params.userId;
    try {
        let pool = await sql.connect(config);
        let result = await pool.request()
            .input('uid', sql.Int, userId)
            .query(`
                SELECT r.ReturnID, r.OrderID, r.Reason, r.Status, r.ReturnDate,
                       o.TotalAmount, o.Phone AS Phone
                FROM Returns r
                JOIN Orders o ON r.OrderID = o.OrderID
                WHERE r.UserID = @uid
                ORDER BY r.ReturnDate DESC
            `);
        res.json(result.recordset);
    } catch (err) {
        console.log(err);
        res.status(500).send('Lỗi Server');
    }
});

// API: Admin - Lấy danh sách yêu cầu trả hàng
app.get('/api/returns', async (req, res) => {
    try {
        let pool = await sql.connect(config);
        let result = await pool.request().query(`
            SELECT r.ReturnID, r.OrderID, r.Reason, r.Status, r.ReturnDate, 
                   o.TotalAmount,
                   COALESCE(o.Phone, u.Phone) AS Phone,
                   u.FullName, u.Email
            FROM Returns r
            JOIN Orders o ON r.OrderID = o.OrderID
            JOIN Users u ON r.UserID = u.UserID
            ORDER BY r.ReturnDate DESC
        `);
        res.json(result.recordset);
    } catch (err) {
        console.log(err);
        res.status(500).send('Lỗi Server');
    }
});

// API: Admin - Duyệt/Từ chối trả hàng
app.post('/api/returns/update', async (req, res) => {
    const { returnId, status } = req.body;
    try {
        let pool = await sql.connect(config);
        await pool.request()
            .input('id', sql.Int, returnId)
            .input('status', sql.NVarChar, status)
            .query(`UPDATE Returns SET Status = @status WHERE ReturnID = @id`);

        res.json({ success: true, message: "✅ Cập nhật trạng thái thành công!" });
    } catch (err) {
        console.log(err);
        res.status(500).send('Lỗi Server');
    }
});

// API: Admin - Lấy danh sách tất cả returns (với thông tin user)
app.get('/api/returns', async (req, res) => {
    try {
        let pool = await sql.connect(config);
        const result = await pool.request().query(`
            SELECT 
                r.ReturnID, r.OrderID, r.Reason, r.Status, r.ReturnDate,
                o.TotalAmount,
                u.FullName, u.Phone
            FROM Returns r
            JOIN Orders o ON r.OrderID = o.OrderID
            JOIN Users u ON r.UserID = u.UserID
            ORDER BY r.ReturnDate DESC
        `);
        res.json(result.recordset);
    } catch (err) {
        console.log(err);
        res.status(500).json({ success: false, message: 'Lỗi Server' });
    }
});

// === TÍNH NĂNG 2: QUẢN LÝ KHO (STOCK MANAGEMENT) ===

// 14. API CHECK STEP: Kiểm tra kho trước khi thanh toán (Theo Variant)


// 15. API TRỪ KHO (Theo Variant)
app.put('/api/products/:id/reduce-stock', async (req, res) => {
    const { quantity, size } = req.body;
    try {
        let pool = await sql.connect(config);

        // 1. Trừ bảng ProductVariants
        await pool.request()
            .input('pid', sql.Int, req.params.id)
            .input('qty', sql.Int, quantity)
            .input('size', sql.NVarChar, size || 'FreeSize')
            .query("UPDATE ProductVariants SET Stock = Stock - @qty WHERE ProductID = @pid AND Size = @size");

        // 2. Đồng bộ lại bảng Products (Quantity = Sum Stocks)
        await pool.request().input('pid', sql.Int, req.params.id).query(`
            UPDATE Products 
            SET Quantity = (SELECT ISNULL(SUM(Stock),0) FROM ProductVariants WHERE ProductID = @pid)
            WHERE ProductID = @pid
        `);

        res.json({ success: true });
    } catch (err) {
        res.status(500).send(err.message);
    }
});

// 18. API FORGOT PASSWORD
app.post('/api/forgot-password', async (req, res) => {
    const { email } = req.body;
    try {
        let pool = await sql.connect(config);

        // 1. Check user exists
        const userCheck = await pool.request().input('e', sql.VarChar, email).query("SELECT UserID FROM Users WHERE Email = @e");
        if (userCheck.recordset.length === 0) {
            return res.status(404).json({ success: false, message: "Email chưa được đăng ký!" });
        }

        // 2. Generate Token
        const token = crypto.randomBytes(32).toString('hex');
        const expiry = new Date(Date.now() + 15 * 60 * 1000); // 15 mins from now

        // 3. Save to DB
        await pool.request()
            .input('email', sql.VarChar, email)
            .input('token', sql.VarChar, token)
            .input('expiry', sql.DateTime, expiry)
            .query("INSERT INTO PasswordResets (Email, Token, ExpiryDate) VALUES (@email, @token, @expiry)");

        // 4. Send Email (MOCK MODE)
        const resetLink = `http://127.0.0.1:5500/reset-password.html?token=${token}`;

        console.log("==================================================");
        console.log("📧 [MOCK EMAIL] Gửi đến: " + email);
        console.log("🔗 LINK RESET PASS: " + resetLink);
        console.log("==================================================");

        res.json({ success: true, message: "Link khôi phục đã gửi vào email! (Check Terminal)" });

    } catch (err) { console.error(err); res.status(500).json({ success: false, message: "Lỗi Server" }); }
});

// 19. API RESET PASSWORD
app.post('/api/reset-password', async (req, res) => {
    const { token, newPassword } = req.body;
    try {
        let pool = await sql.connect(config);

        // 1. Verify Token
        const check = await pool.request()
            .input('token', sql.VarChar, token)
            .query("SELECT * FROM PasswordResets WHERE Token = @token AND ExpiryDate > GETDATE()");

        if (check.recordset.length === 0) {
            return res.status(400).json({ success: false, message: "Link không hợp lệ hoặc đã hết hạn!" });
        }

        const email = check.recordset[0].Email;

        // 2. Hash New Password
        const hashed = await bcrypt.hash(newPassword, 10);

        // 3. Update User Password
        await pool.request()
            .input('pass', sql.VarChar, hashed)
            .input('email', sql.VarChar, email)
            .query("UPDATE Users SET Password = @pass WHERE Email = @email");

        // 4. Delete Token (Prevent reuse)
        await pool.request().input('token', sql.VarChar, token).query("DELETE FROM PasswordResets WHERE Token = @token");

        res.json({ success: true, message: "Đổi mật khẩu thành công! Vui lòng đăng nhập lại." });

    } catch (err) { console.error(err); res.status(500).json({ success: false, message: "Lỗi Server" }); }
});

app.listen(5000, () => {
    console.log('Server đang chạy tại http://127.0.0.1:5000 ...');
});

// Hàm preview ảnh khi chọn file
function previewImage(fileInput) {
    const file = fileInput.files[0];
    if (file) {
        const reader = new FileReader();
        reader.onload = function (e) {
            document.getElementById('preview-img').src = e.target.result;
            document.getElementById('img-preview').style.display = 'block';
        };
        reader.onerror = () => alert('Lỗi đọc file ảnh');
        reader.readAsDataURL(file);
    }
}

// Hàm convert file ảnh thành Base64
function getImageBase64(fileInput) {
    return new Promise((resolve, reject) => {
        const file = fileInput.files[0];
        if (!file) {
            reject('Vui lòng chọn ảnh!');
            return;
        }

        const reader = new FileReader();
        reader.onload = function (e) {
            resolve(e.target.result);
        };
        reader.onerror = () => reject('Lỗi đọc file ảnh');
        reader.readAsDataURL(file);
    });
}

// Hàm thêm sản phẩm (đã cập nhật để dùng Base64)
async function addProduct() {
    console.log("Đang bấm nút thêm...");

    const name = document.getElementById('p-name').value;
    const price = document.getElementById('p-price').value;
    const costPrice = document.getElementById('p-cost').value;
    const description = document.getElementById('p-desc').value;
    const category = document.getElementById('p-cat').value;
    const subCategory = document.getElementById('p-subcat').value;
    const fileInput = document.getElementById('p-img');

    if (!name || !price || !costPrice || !fileInput.files.length) {
        return alert("⚠️ Vui lòng nhập đầy đủ: Tên, Giá bán, Giá gốc và Ảnh!");
    }

    if (!category || !subCategory) {
        return alert("⚠️ Vui lòng chọn danh mục!");
    }

    try {
        // Convert ảnh thành Base64
        const imageData = await getImageBase64(fileInput);

        const data = {
            name,
            price: parseFloat(price),
            costPrice: parseFloat(costPrice),
            imageURL: imageData,  // Gửi Base64 thay vì URL
            description,
            category,
            subCategory
        };

        const res = await fetch('http://127.0.0.1:5000/api/products/add', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });

        const result = await res.json();

        if (result.success) {
            alert("✅ " + result.message);
            // Reset form
            document.getElementById('p-name').value = '';
            document.getElementById('p-cost').value = '';
            document.getElementById('p-price').value = '';
            document.getElementById('p-desc').value = '';
            document.getElementById('p-img').value = '';
            document.getElementById('img-preview').style.display = 'none';
            document.getElementById('p-cat').value = '';
            document.getElementById('p-subcat').value = '';
            loadProducts();
        } else {
            alert("❌ Lỗi: " + result.message);
        }
    } catch (e) {
        console.error(e);
        alert("⚠️ " + e);
    }
}

// === API 3: SEARCH PRODUCT ===

// API: Tìm kiếm sản phẩm
app.get('/api/products/search', async (req, res) => {
    try {
        const keyword = req.query.q || '';
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 8;
        const offset = (page - 1) * limit;

        let pool = await sql.connect(config);

        const result = await pool.request()
            .input('keyword', sql.NVarChar, `%${keyword}%`)
            .query(`
                SELECT p.*, 
                       (SELECT TOP 1 Color FROM ProductVariants WHERE ProductID = p.ProductID) AS Color,
                       CAST(AVG(CAST(r.Rating AS DECIMAL(3, 2))) AS DECIMAL(3, 2)) AS AvgRating, 
                       COUNT(r.ReviewID) AS ReviewCount
                FROM Products p 
                LEFT JOIN Reviews r ON p.ProductID = r.ProductID
                WHERE p.Name LIKE @keyword OR p.Description LIKE @keyword
                GROUP BY 
                    p.ProductID, p.Name, p.Price, p.CostPrice, p.ImageURL, 
                    p.Description, p.Category, p.SubCategory, p.Quantity
                ORDER BY p.ProductID DESC
                OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY
            `);

        res.json(result.recordset);
    } catch (err) {
        console.log(err);
        res.status(500).json({ success: false, message: "Lỗi Server" });
    }
});

// === API 4: FILTER PRODUCT ===

// API: Lọc sản phẩm theo category, giá, sort
app.get('/api/products/filter', async (req, res) => {
    try {
        const category = req.query.category;
        const subCategory = req.query.subCategory;
        const minPrice = parseFloat(req.query.minPrice) || 0;
        const maxPrice = parseFloat(req.query.maxPrice) || 999999999;
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 8;
        const offset = (page - 1) * limit;
        const sortBy = req.query.sort || 'newest';

        let pool = await sql.connect(config);

        // ✅ BUILD WHERE CLAUSE AN TOÀN
        let whereClause = `WHERE p.Price BETWEEN @minPrice AND @maxPrice`;
        const request = pool.request()
            .input('minPrice', sql.Decimal, minPrice)
            .input('maxPrice', sql.Decimal, maxPrice);

        if (category && category !== 'All') {
            whereClause += ` AND p.Category = @category`;
            request.input('category', sql.NVarChar, category);
        }

        if (subCategory && subCategory !== 'All') {
            whereClause += ` AND p.SubCategory = @subCategory`;
            request.input('subCategory', sql.NVarChar, subCategory);
        }

        // ✅ ORDER CLAUSE
        let orderClause = 'ORDER BY p.ProductID DESC';
        if (sortBy === 'price-asc') orderClause = 'ORDER BY p.Price ASC';
        if (sortBy === 'price-desc') orderClause = 'ORDER BY p.Price DESC';
        if (sortBy === 'rating') orderClause = 'ORDER BY AvgRating DESC, p.ProductID DESC';

        // ✅ BUILD QUERY
        const result = await request.query(`
            SELECT p.*, 
                   CAST(AVG(CAST(r.Rating AS DECIMAL(3, 2))) AS DECIMAL(3, 2)) AS AvgRating, 
                   COUNT(r.ReviewID) AS ReviewCount
            FROM Products p 
            LEFT JOIN Reviews r ON p.ProductID = r.ProductID
            ${whereClause}
            GROUP BY 
                p.ProductID, p.Name, p.Price, p.CostPrice, p.ImageURL, 
                p.Description, p.Category, p.SubCategory, p.Quantity
            ${orderClause}
            OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY
        `);

        res.json(result.recordset);
    } catch (err) {
        console.log(err);
        res.status(500).json({ success: false, message: "Lỗi Server: " + err.message });
    }
});
// API WISHLIST - ĐƠN GIẢN
app.post('/api/wishlist/add', async (req, res) => {
    try {
        const { userId, productId } = req.body;
        let pool = await sql.connect(config);
        await pool.request()
            .input('uid', sql.Int, userId)
            .input('pid', sql.Int, productId)
            .query('INSERT INTO Wishlist (UserID, ProductID) VALUES (@uid, @pid)');
        res.json({ success: true, message: "OK" });
    } catch (err) {
        console.log("WISHLIST ADD ERROR:", err.message);
        res.status(500).json({ success: false, message: err.message });
    }
});

// API 2: Lấy danh sách wishlist của user
app.get('/api/wishlist/:userId', async (req, res) => {
    try {
        const userId = parseInt(req.params.userId);
        let pool = await sql.connect(config);

        const result = await pool.request()
            .input('userId', sql.Int, userId)
            .query(`
                SELECT p.*, w.WishlistID, w.CreatedAt,
                       CAST(AVG(CAST(r.Rating AS DECIMAL(3, 2))) AS DECIMAL(3, 2)) AS AvgRating,
                       COUNT(r.ReviewID) AS ReviewCount
                FROM Wishlist w
                INNER JOIN Products p ON w.ProductID = p.ProductID
                LEFT JOIN Reviews r ON p.ProductID = r.ProductID
                WHERE w.UserID = @userId
                GROUP BY p.ProductID, p.Name, p.Price, p.CostPrice, p.ImageURL, 
                         p.Description, p.Category, p.SubCategory, p.Quantity,
                         w.WishlistID, w.CreatedAt
                ORDER BY w.CreatedAt DESC
            `);

        res.json({ success: true, data: result.recordset });
    } catch (err) {
        console.log("WISHLIST GET ERROR:", err.message);
        res.status(500).json({ success: false, message: err.message });
    }
});

app.get('/api/wishlist/check/:userId/:productId', async (req, res) => {
    try {
        const { userId, productId } = req.params;
        let pool = await sql.connect(config);
        const result = await pool.request()
            .input('uid', sql.Int, userId)
            .input('pid', sql.Int, productId)
            .query('SELECT 1 FROM Wishlist WHERE UserID = @uid AND ProductID = @pid');
        res.json({ success: true, isWishlisted: result.recordset.length > 0 });
    } catch (err) {
        console.log("WISHLIST CHECK ERROR:", err.message);
        res.status(500).json({ success: false, message: err.message });
    }
});

app.delete('/api/wishlist/:userId/:productId', async (req, res) => {
    try {
        const { userId, productId } = req.params;
        let pool = await sql.connect(config);
        await pool.request()
            .input('uid', sql.Int, userId)
            .input('pid', sql.Int, productId)
            .query('DELETE FROM Wishlist WHERE UserID = @uid AND ProductID = @pid');
        res.json({ success: true, message: "OK" });
    } catch (err) {
        console.log("WISHLIST DELETE ERROR:", err.message);
        res.status(500).json({ success: false, message: err.message });
    }
});

// === NEW ENDPOINTS ===

// 18. API GET USER INFO
app.get('/api/user/:userId', async (req, res) => {
    const userId = req.params.userId;
    try {
        let pool = await sql.connect(config);
        const result = await pool.request()
            .input('uid', sql.Int, userId)
            .query('SELECT UserID, FullName, Email, Role, Phone, Address FROM Users WHERE UserID = @uid');

        if (result.recordset.length === 0) {
            return res.status(404).json({ success: false, message: "User not found" });
        }
        res.json({ success: true, user: result.recordset[0] });
    } catch (err) {
        res.status(500).send('Server Error');
    }
});

// === TÍNH NĂNG 3: QUẢN LÝ VOUCHER (REAL DB) ===

// API: Lấy danh sách Voucher (Admin)
app.get('/api/vouchers', async (req, res) => {
    try {
        let pool = await sql.connect(config);
        let result = await pool.request().query("SELECT * FROM Vouchers ORDER BY ExpiryDate DESC");
        res.json(result.recordset);
    } catch (err) { res.status(500).send('Lỗi Server'); }
});

// API: Tạo Voucher (Admin)
app.post('/api/vouchers', async (req, res) => {
    const { code, type, value, minOrder, quantity, expiryDate } = req.body;
    try {
        let pool = await sql.connect(config);

        // Validation
        const check = await pool.request().input('code', sql.VarChar, code).query("SELECT 1 FROM Vouchers WHERE Code = @code");
        if (check.recordset.length > 0) return res.json({ success: false, message: "Mã code đã tồn tại!" });

        await pool.request()
            .input('code', sql.VarChar, code)
            .input('type', sql.VarChar, type)
            .input('val', sql.Decimal, value)
            .input('min', sql.Decimal, minOrder)
            .input('qty', sql.Int, quantity)
            .input('exp', sql.DateTime, expiryDate)
            .query(`
                INSERT INTO Vouchers (Code, Type, Value, MinOrder, Quantity, ExpiryDate)
                VALUES (@code, @type, @val, @min, @qty, @exp)
            `);

        res.json({ success: true, message: "Tạo voucher thành công!" });
    } catch (err) {
        console.error(err);
        res.status(500).json({ success: false, message: "Lỗi Server" });
    }
});

// API: Xóa Voucher (Admin)
app.delete('/api/vouchers/:code', async (req, res) => {
    try {
        let pool = await sql.connect(config);
        await pool.request().input('code', sql.VarChar, req.params.code).query("DELETE FROM Vouchers WHERE Code = @code");
        res.json({ success: true });
    } catch (err) { res.status(500).send('Lỗi Server'); }
});

// API: Kiểm tra Voucher (Cho Checkout)
app.post('/api/vouchers/validate', async (req, res) => {
    const { code, totalAmount } = req.body;
    try {
        let pool = await sql.connect(config);
        const result = await pool.request().input('code', sql.VarChar, code).query("SELECT * FROM Vouchers WHERE Code = @code");

        // 1. Kiểm tra tồn tại
        if (result.recordset.length === 0) return res.json({ success: false, message: "Mã giảm giá không tồn tại" });

        const voucher = result.recordset[0];
        const now = new Date();

        // 2. Kiểm tra điều kiện
        if (voucher.Quantity <= 0) return res.json({ success: false, message: "Mã này đã hết lượt dùng" });
        if (new Date(voucher.ExpiryDate) < now) return res.json({ success: false, message: "Mã đã hết hạn" });
        if (totalAmount < voucher.MinOrder) return res.json({ success: false, message: `Đơn tối thiểu ${voucher.MinOrder.toLocaleString()}đ mới được dùng mã này` });

        // 3. Tính giảm giá
        let discount = 0;
        if (voucher.Type === 'percent') {
            discount = totalAmount * (voucher.Value / 100);
            // Giới hạn giảm tối đa nếu cần (optional), ở đây tạm chưa làm
        } else {
            discount = voucher.Value;
        }

        // Đảm bảo không giảm quá tổng tiền
        if (discount > totalAmount) discount = totalAmount;

        res.json({ success: true, valid: true, discount: discount, message: `Áp dụng mã thành công! Giảm ${discount.toLocaleString()}đ` });

    } catch (err) {
        console.log(err);
        res.status(500).send('Server Error');
    }
});
// 19. API UPDATE PRODUCT (CÓ VARIANTS)
// 8. API: Sửa sản phẩm (CÓ VARIANTS + GALLERY)
app.put('/api/products/:id', async (req, res) => {
    const pid = req.params.id;
    // images: array of base64/url
    const { name, price, costPrice, description, category, subCategory, imageURL, variants, images } = req.body;
    console.log(`[PUT] Update Product ${pid}. Images count: ${images ? images.length : 'undefined'}. Variants: ${variants ? variants.length : 'undefined'}`);

    try {
        let pool = await sql.connect(config);
        const transaction = new sql.Transaction(pool);
        await transaction.begin();

        try {
            // 1. Update Products Table
            await transaction.request()
                .input('pid', sql.Int, pid)
                .input('name', sql.NVarChar, name)
                .input('price', sql.Decimal, price)
                .input('costPrice', sql.Decimal, costPrice)
                .input('desc', sql.NVarChar, description)
                .input('img', sql.NVarChar, imageURL)
                .input('cat', sql.NVarChar, category)
                .input('sub', sql.NVarChar, subCategory)
                .query(`
                    UPDATE Products 
                    SET Name = @name, Price = @price, CostPrice = @costPrice,
                        Description = @desc, ImageURL = @img, Category = @cat, SubCategory = @sub
                    WHERE ProductID = @pid
                `);

            // 2. Update Variants - Strategy: Delete ALL old variants and Insert NEW ones
            await transaction.request().input('pid', sql.Int, pid).query("DELETE FROM ProductVariants WHERE ProductID = @pid");

            // Recalculate Total Quantity
            let totalQty = 0;

            if (variants && variants.length > 0) {
                for (const v of variants) {
                    const s = parseInt(v.stock) || 0;
                    totalQty += s;
                    await transaction.request()
                        .input('pid', sql.Int, pid)
                        .input('size', sql.NVarChar, v.size)
                        .input('stock', sql.Int, s)
                        .query("INSERT INTO ProductVariants (ProductID, Size, Stock) VALUES (@pid, @size, @stock)");
                }
            }

            // Update Total Quantity in Products table
            await transaction.request()
                .input('pid', sql.Int, pid)
                .input('qty', sql.Int, totalQty)
                .query("UPDATE Products SET Quantity = @qty WHERE ProductID = @pid");

            // 3. Update Gallery Images (If provided)
            if (images && Array.isArray(images)) {
                // Delete old images
                await transaction.request().input('pid', sql.Int, pid).query("DELETE FROM ProductImages WHERE ProductID = @pid");

                // Insert new images
                for (const img of images) {
                    await transaction.request()
                        .input('pid', sql.Int, pid)
                        .input('url', sql.NVarChar, img)
                        .query("INSERT INTO ProductImages (ProductID, ImageURL) VALUES (@pid, @url)");
                }
            }

            await transaction.commit();
            res.json({ success: true, message: "Cập nhật thành công!" });
        } catch (err) {
            await transaction.rollback();
            throw err;
        }
    } catch (err) {
        console.log(err);
        res.status(500).json({ success: false, message: "Lỗi Server" });
    }
});

// 12. API: Lấy Variants & Images Của 1 Sản Phẩm
app.get('/api/products/:id/variants', async (req, res) => {
    const pid = req.params.id;
    try {
        let pool = await sql.connect(config);

        // 12.1 Get Variants
        const variants = await pool.request()
            .input('pid', sql.Int, pid)
            .query("SELECT * FROM ProductVariants WHERE ProductID = @pid");

        // 12.2 Get Images (Gallery)
        const images = await pool.request()
            .input('pid', sql.Int, pid)
            .query("SELECT ImageURL FROM ProductImages WHERE ProductID = @pid");

        // Combine info? Or logic in frontend?
        // Current frontend expects array of variants. 
        // We will modify frontend to call a separate API for images or just assume this returns variants.
        // BUT logic requires "variants" so we keep this as variants only to not break existing frontend.
        // We will create a NEW API for Full Details including Images.

        res.json(variants.recordset);
    } catch (err) { res.status(500).send('Lỗi Server'); }
});

// 13. API: Lấy chi tiết đầy đủ sản phẩm (Images + Variants + Info)
app.get('/api/products/:id/full', async (req, res) => {
    const pid = req.params.id;
    try {
        let pool = await sql.connect(config);

        const p = await pool.request().input('pid', sql.Int, pid).query("SELECT * FROM Products WHERE ProductID = @pid");
        if (p.recordset.length === 0) return res.status(404).json({ message: "Not found" });

        const v = await pool.request().input('pid', sql.Int, pid).query("SELECT * FROM ProductVariants WHERE ProductID = @pid");
        const i = await pool.request().input('pid', sql.Int, pid).query("SELECT ImageURL FROM ProductImages WHERE ProductID = @pid");

        // Fallback: If no gallery images, use the main product image
        let images = i.recordset.map(x => x.ImageURL);
        if (images.length === 0 && p.recordset[0].ImageURL) {
            images = [p.recordset[0].ImageURL];
        }

        res.json({
            product: p.recordset[0],
            variants: v.recordset,
            images: images
        });
    } catch (e) { res.status(500).send("Error"); }
});

// 7. API Admin - Thêm sản phẩm mới (CÓ QUANTITY + VALIDATION + GALLERY)
app.post('/api/products/add', async (req, res) => {
    // variants: [{size: 'S', stock: 10}, ...]
    // images: ['base64_string_1', 'base64_string_2', ...] (Optional)
    // imageURL: Main Image (Thumbnail)
    const { name, price, costPrice, description, category, subCategory, imageURL, variants, images } = req.body;

    if (!variants || variants.length === 0) {
        return res.status(400).json({ success: false, message: "Phải có ít nhất 1 size/số lượng!" });
    }

    // Calculate total quantity
    const totalQty = variants.reduce((sum, v) => sum + (parseInt(v.stock) || 0), 0);

    try {
        let pool = await sql.connect(config);
        const transaction = new sql.Transaction(pool);
        await transaction.begin();

        try {
            // 1. Insert Product
            const result = await transaction.request()
                .input('name', sql.NVarChar, name)
                .input('price', sql.Decimal, price)
                .input('costPrice', sql.Decimal, costPrice)
                .input('desc', sql.NVarChar, description)
                .input('img', sql.NVarChar, imageURL)
                .input('cat', sql.NVarChar, category)
                .input('sub', sql.NVarChar, subCategory)
                .input('qty', sql.Int, totalQty)
                .query(`
                    INSERT INTO Products (Name, Price, CostPrice, Description, ImageURL, Category, SubCategory, Quantity) 
                    OUTPUT INSERTED.ProductID
                    VALUES (@name, @price, @costPrice, @desc, @img, @cat, @sub, @qty)
                `);

            const newProductId = result.recordset[0].ProductID;

            // 2. Insert Variants with Color
            for (const v of variants) {
                await transaction.request()
                    .input('pid', sql.Int, newProductId)
                    .input('size', sql.NVarChar, v.size)
                    .input('stock', sql.Int, v.stock)
                    .input('color', sql.NVarChar, v.color || 'Đen')
                    .query("INSERT INTO ProductVariants (ProductID, Size, Stock, Color) VALUES (@pid, @size, @stock, @color)");
            }

            // 3. Insert Gallery Images (Nếu có)
            if (images && Array.isArray(images) && images.length > 0) {
                for (const img of images) {
                    await transaction.request()
                        .input('pid', sql.Int, newProductId)
                        .input('url', sql.NVarChar, img)
                        .query("INSERT INTO ProductImages (ProductID, ImageURL) VALUES (@pid, @url)");
                }
            } else {
                // Fallback: Insert main image as the first gallery image if no gallery provided
                await transaction.request()
                    .input('pid', sql.Int, newProductId)
                    .input('url', sql.NVarChar, imageURL)
                    .query("INSERT INTO ProductImages (ProductID, ImageURL) VALUES (@pid, @url)");
            }

            await transaction.commit();
            res.json({ success: true, message: "Thêm sản phẩm thành công!" });
        } catch (err) {
            await transaction.rollback();
            throw err;
        }

    } catch (err) {
        console.log(err);
        res.status(500).json({ success: false, message: "Lỗi Server: " + err.message });
    }
});

// API: Thêm Voucher Mới
app.post('/api/vouchers', async (req, res) => {
    const { code, type, value, minOrder, quantity, expiryDate } = req.body;
    try {
        let pool = await sql.connect(config);
        await pool.request()
            .input('code', sql.VarChar, code.toUpperCase())
            .input('type', sql.VarChar, type)
            .input('value', sql.Decimal, value)
            .input('minOrder', sql.Decimal, minOrder || 0)
            .input('quantity', sql.Int, quantity || 100)
            .input('expiry', sql.DateTime, expiryDate)
            .query(`INSERT INTO Vouchers (Code, Type, Value, MinOrder, Quantity, ExpiryDate) 
                    VALUES (@code, @type, @value, @minOrder, @quantity, @expiry)`);
        res.json({ success: true, message: "✅ Đã tạo mã giảm giá!" });
    } catch (err) {
        console.log(err);
        res.status(500).json({ success: false, message: "Lỗi: Mã có thể đã tồn tại" });
    }
});

// API: Xóa Voucher
app.delete('/api/vouchers/:code', async (req, res) => {
    try {
        let pool = await sql.connect(config);
        await pool.request().input('code', sql.VarChar, req.params.code)
            .query("DELETE FROM Vouchers WHERE Code = @code");
        res.json({ success: true, message: "Đã xóa mã!" });
    } catch (err) { res.status(500).send('Lỗi Server'); }
});

// API: Validate Voucher (Database Real Check)
app.post('/api/vouchers/validate', async (req, res) => {
    const { code, totalAmount } = req.body;
    try {
        let pool = await sql.connect(config);

        // 1. Tìm voucher
        let result = await pool.request().input('code', sql.VarChar, code).query("SELECT * FROM Vouchers WHERE Code = @code");
        if (result.recordset.length === 0) return res.json({ success: false, message: "Mã không tồn tại" });

        const voucher = result.recordset[0];
        const now = new Date();

        // 2. Kiểm tra điều kiện
        if (voucher.Quantity <= 0) return res.json({ success: false, message: "Mã này đã hết lượt dùng" });
        if (new Date(voucher.ExpiryDate) < now) return res.json({ success: false, message: "Mã đã hết hạn" });
        if (totalAmount < voucher.MinOrder) return res.json({ success: false, message: `Đơn tối thiểu ${voucher.MinOrder.toLocaleString()}đ` });

        // 3. Tính giảm giá
        let discount = 0;
        if (voucher.Type === 'percent') {
            discount = totalAmount * (voucher.Value / 100);
            // Giới hạn giảm tối đa nếu cần (optional), ở đây tạm chưa làm
        } else {
            discount = voucher.Value;
        }

        res.json({ success: true, valid: true, discount: discount, message: "Áp dụng mã thành công!" });

    } catch (err) {
        console.log(err);
        res.status(500).send('Server Error');
    }
});


// === TÍNH NĂNG 4: EMAIL NOTIFICATION (SIMULATION) ===

// Hàm gửi email giả lập (Mock)
function sendEmailMock(to, subject, content) {
    console.log("---------------------------------------------------");
    console.log(`📧 [MOCK EMAIL] Sending to: ${to}`);
    console.log(`📝 Subject: ${subject}`);
    console.log(`📄 Content:\n${content}`);
    console.log("---------------------------------------------------");
    // Ở đây nếu muốn dùng thật thì tích hợp nodemailer
}

// === TÍNH NĂNG 5: HỆ THỐNG CẤU HÌNH (CONFIG) ===

// API: Lấy cấu hình (Public)
app.get('/api/config', async (req, res) => {
    try {
        let pool = await sql.connect(config);
        let result = await pool.request().query("SELECT * FROM SystemSettings");

        // Convert array to object
        const settings = {};
        result.recordset.forEach(row => {
            settings[row.Key] = row.Value;
        });
        res.json(settings);
    } catch (err) { res.status(500).send('Lỗi Server'); }
});

// API: Cập nhật cấu hình (Admin only)
app.post('/api/config/update', async (req, res) => {
    const { logoText, logoSubText, logoImage, bannerUrl } = req.body;
    try {
        let pool = await sql.connect(config);
        const transaction = new sql.Transaction(pool);
        await transaction.begin();

        try {
            const reqT = new sql.Request(transaction);
            // Helper function to upsert
            const upsert = async (key, value) => {
                await reqT.query(`
                    MERGE SystemSettings AS target
                    USING (SELECT '${key}' AS [Key], N'${value}' AS [Value]) AS source
                    ON (target.[Key] = source.[Key])
                    WHEN MATCHED THEN
                        UPDATE SET target.[Value] = source.[Value]
                    WHEN NOT MATCHED THEN
                        INSERT ([Key], [Value], [Type]) VALUES (source.[Key], source.[Value], 'text');
                `);
            };

            if (logoText !== undefined) await upsert('LogoText', logoText);
            if (logoSubText !== undefined) await upsert('LogoSubText', logoSubText);
            if (logoImage !== undefined) await upsert('LogoImage', logoImage);
            if (bannerUrl !== undefined) await upsert('BannerUrl', bannerUrl);

            await transaction.commit();
            res.json({ success: true, message: "✅ Cập nhật cấu hình thành công!" });
        } catch (err) {
            await transaction.rollback();
            console.log(err);
            res.status(500).json({ success: false, message: "Lỗi cập nhật cấu hình" });
        }
    } catch (err) { res.status(500).send('Lỗi Server'); }
});

// API: Checkout (Xử lý đơn hàng + Voucher)
app.post('/api/checkout', async (req, res) => {
    const { userId, cart, total, address, phone, paymentMethod, voucherCode, shippingFee } = req.body;

    // Validate
    if (!cart || cart.length === 0) return res.status(400).json({ success: false, message: "Giỏ hàng trống" });

    try {
        let pool = await sql.connect(config);

        // 1. Check User Lock Status
        if (userId) {
            const uCheck = await pool.request().input('uid', sql.Int, userId).query("SELECT IsLocked, Email FROM Users WHERE UserID = @uid");
            if (uCheck.recordset.length > 0) {
                if (uCheck.recordset[0].IsLocked) return res.json({ success: false, message: "⛔ Tài khoản của bạn đã bị KHÓA! Không thể đặt hàng." });
            }
        }

        const transaction = new sql.Transaction(pool);
        await transaction.begin();

        try {
            // 2. Handle Voucher (Deduction & Validation)
            let discountAmount = 0;
            let finalVoucherCode = null;

            if (voucherCode) {
                // Validate again to be sure
                const vRes = await transaction.request().input('code', sql.VarChar, voucherCode).query("SELECT * FROM Vouchers WHERE Code = @code");
                if (vRes.recordset.length > 0) {
                    const voucher = vRes.recordset[0];
                    if (voucher.Quantity > 0 && new Date(voucher.ExpiryDate) >= new Date()) {
                        finalVoucherCode = voucherCode;

                        // Calculate discount (Optimistic - relying on frontend total, but usually we should recalculate)
                        // For simplicity, we assume 'total' passed from frontend is the Final Amount after discount.
                        // We should store what the discount WAS. 
                        // Let's rely on stored Voucher params to estimate or just store the code.
                        // Ideally we save DiscountAmount in Orders. Assuming frontend calculation is correct for now or we just track the code.

                        // Decrement Voucher Quantity
                        await transaction.request().input('code', sql.VarChar, voucherCode).query("UPDATE Vouchers SET Quantity = Quantity - 1 WHERE Code = @code");
                    }
                }
            }

            // 3. Insert Order
            const orderRes = await transaction.request()
                .input('uid', sql.Int, userId)
                .input('total', sql.Decimal, total) // This is the Final Total
                .input('status', sql.NVarChar, 'Chờ xác nhận')
                .input('pay', sql.NVarChar, paymentMethod)
                .input('addr', sql.NVarChar, address)
                .input('phone', sql.VarChar, phone)
                .input('fee', sql.Decimal, shippingFee || 0)
                .input('vCode', sql.VarChar, finalVoucherCode)
                .query(`
                    INSERT INTO Orders (UserID, OrderDate, TotalAmount, Status, PaymentMethod, ShippingAddress, Phone, ShippingFee, VoucherCode)
                    OUTPUT INSERTED.OrderID
                    VALUES (@uid, GETDATE(), @total, @status, @pay, @addr, @phone, @fee, @vCode);
                `);

            const orderId = orderRes.recordset[0].OrderID;

            // 4. Insert OrderDetails AND Reduce Stock (Atomic)
            for (const item of cart) {
                await transaction.request()
                    .input('oid', sql.Int, orderId)
                    .input('pid', sql.Int, item.ProductID)
                    .input('qty', sql.Int, item.quantity)
                    .input('price', sql.Decimal, item.Price)
                    .input('size', sql.VarChar, item.size || 'FreeSize')
                    .query(`
                        INSERT INTO OrderDetails (OrderID, ProductID, Quantity, Price, Size)
                        VALUES (@oid, @pid, @qty, @price, @size)
                    `);

                // ✅ CRITICAL: Deduct Stock (Server-Side)
                if (item.size && item.size !== 'FreeSize') {
                    // Trừ kho Variant
                    const stockRes = await transaction.request()
                        .input('pid', sql.Int, item.ProductID)
                        .input('size', sql.NVarChar, item.size)
                        .input('qty', sql.Int, item.quantity)
                        .query(`
                            UPDATE ProductVariants 
                            SET Stock = Stock - @qty 
                            WHERE ProductID = @pid AND Size = @size AND Stock >= @qty
                        `);

                    if (stockRes.rowsAffected[0] === 0) {
                        throw new Error(`Sản phẩm "${item.Name}" (Size ${item.size}) đã hết hàng hoặc không đủ số lượng!`);
                    }
                } else {
                    // Trừ kho Product dại diện (nếu không dùng variant)
                    const stockRes = await transaction.request()
                        .input('pid', sql.Int, item.ProductID)
                        .input('qty', sql.Int, item.quantity)
                        .query(`
                            UPDATE Products 
                            SET Quantity = Quantity - @qty 
                            WHERE ProductID = @pid AND Quantity >= @qty
                        `);

                    if (stockRes.rowsAffected[0] === 0) {
                        throw new Error(`Sản phẩm "${item.Name}" đã hết hàng!`);
                    }
                }
            }

            await transaction.commit();

            // 5. Send Email (Mock)
            sendEmailMock("admin@store.com", `Đơn hàng mới #${orderId}`, `Khách hàng đã đặt đơn trị giá ${total.toLocaleString()}đ`);

            res.json({ success: true, orderId: orderId, message: "Đặt hàng thành công!" });

        } catch (err) {
            await transaction.rollback();
            console.error(err);
            res.status(500).json({ success: false, message: "Lỗi xử lý đơn hàng" });
        }
    } catch (err) { res.status(500).send("Lỗi kết nối CSDL"); }
});

// API: Analytics Dashboard
app.get('/api/analytics/dashboard', async (req, res) => {
    try {
        let pool = await sql.connect(config);

        // 1. Revenue Last 7 Days
        const revenueRes = await pool.request().query(`
            SELECT FORMAT(OrderDate, 'yyyy-MM-dd') AS Date, SUM(TotalAmount) AS Revenue, COUNT(OrderID) AS Orders
            FROM Orders
            WHERE Status != N'Đã hủy' AND OrderDate >= DATEADD(day, -7, GETDATE())
            GROUP BY FORMAT(OrderDate, 'yyyy-MM-dd')
            ORDER BY Date ASC
        `);

        // 2. Top 5 Products
        const topProductsRes = await pool.request().query(`
            SELECT TOP 5 p.Name, SUM(od.Quantity) AS Sold
            FROM OrderDetails od
            JOIN Products p ON od.ProductID = p.ProductID
            JOIN Orders o ON od.OrderID = o.OrderID
            WHERE o.Status != N'Đã hủy'
            GROUP BY p.Name
            ORDER BY Sold DESC
        `);

        // 3. Category Distribution
        const categoryRes = await pool.request().query(`
            SELECT p.Category, COUNT(od.ProductID) AS SoldCount
            FROM OrderDetails od
            JOIN Products p ON od.ProductID = p.ProductID
            JOIN Orders o ON od.OrderID = o.OrderID
            WHERE o.Status != N'Đã hủy'
            GROUP BY p.Category
        `);

        res.json({
            revenue: revenueRes.recordset,
            topProducts: topProductsRes.recordset,
            categories: categoryRes.recordset
        });

    } catch (err) {
        console.error(err);
        res.status(500).send('Server Error');
    }
});

// === VOUCHERS MANAGEMENT ===
// API: Lấy danh sách vouchers
app.get('/api/vouchers', async (req, res) => {
    try {
        let pool = await sql.connect(config);
        const result = await pool.request().query('SELECT * FROM Vouchers ORDER BY ExpiryDate DESC');
        res.json(result.recordset);
    } catch (err) {
        console.log(err);
        res.status(500).json([]);
    }
});

// API: Tạo voucher mới
app.post('/api/vouchers', async (req, res) => {
    const { code, type, value, minOrder, quantity, expiryDate } = req.body;
    try {
        let pool = await sql.connect(config);
        await pool.request()
            .input('code', sql.VarChar, code)
            .input('type', sql.VarChar, type)
            .input('value', sql.Decimal, value)
            .input('minOrder', sql.Decimal, minOrder || 0)
            .input('quantity', sql.Int, quantity || 100)
            .input('expiry', sql.DateTime, expiryDate)
            .query(`INSERT INTO Vouchers (Code, Type, Value, MinOrder, Quantity, ExpiryDate) 
                    VALUES (@code, @type, @value, @minOrder, @quantity, @expiry)`);
        res.json({ success: true, message: '✅ Tạo voucher thành công!' });
    } catch (err) {
        console.log(err);
        res.status(500).json({ success: false, message: 'Lỗi: ' + err.message });
    }
});

// API: Xóa voucher
app.delete('/api/vouchers/:code', async (req, res) => {
    try {
        let pool = await sql.connect(config);
        await pool.request()
            .input('code', sql.VarChar, req.params.code)
            .query('DELETE FROM Vouchers WHERE Code = @code');
        res.json({ success: true, message: '✅ Đã xóa voucher!' });
    } catch (err) {
        console.log(err);
        res.status(500).json({ success: false, message: 'Lỗi Server' });
    }
});

// === PRODUCTS EXTENDED APIs ===
// API: Lấy thông tin đầy đủ sản phẩm (product + images + variants)
app.get('/api/products/:id/full', async (req, res) => {
    try {
        let pool = await sql.connect(config);

        // Get product info
        const product = await pool.request()
            .input('id', sql.Int, req.params.id)
            .query('SELECT * FROM Products WHERE ProductID = @id');

        if (product.recordset.length === 0) {
            return res.status(404).json({ success: false, message: 'Product not found' });
        }

        // Get images
        const images = await pool.request()
            .input('id', sql.Int, req.params.id)
            .query('SELECT ImageURL FROM ProductImages WHERE ProductID = @id ORDER BY ImageID');

        // Get variants
        const variants = await pool.request()
            .input('id', sql.Int, req.params.id)
            .query('SELECT * FROM ProductVariants WHERE ProductID = @id');

        res.json({
            product: product.recordset[0],
            images: images.recordset.map(i => i.ImageURL),
            variants: variants.recordset
        });
    } catch (err) {
        console.log(err);
        res.status(500).json({ success: false, message: 'Lỗi Server' });
    }
});

// API: Lấy variants của sản phẩm
app.get('/api/products/:id/variants', async (req, res) => {
    try {
        let pool = await sql.connect(config);
        const result = await pool.request()
            .input('id', sql.Int, req.params.id)
            .query('SELECT * FROM ProductVariants WHERE ProductID = @id');
        res.json(result.recordset);
    } catch (err) {
        console.log(err);
        res.status(500).json([]);
    }
});

// === ANALYTICS DASHBOARD ===
// API: Analytics Dashboard Data
app.get('/api/analytics/dashboard', async (req, res) => {
    try {
        let pool = await sql.connect(config);

        // Revenue by date (last 7 days)
        const revenue = await pool.request().query(`
            SELECT 
                CONVERT(VARCHAR(10), OrderDate, 23) AS Date,
                SUM(TotalAmount) AS Revenue
            FROM Orders
            WHERE OrderDate >= DATEADD(day, -7, GETDATE()) AND Status != N'Đã hủy'
            GROUP BY CONVERT(VARCHAR(10), OrderDate, 23)
            ORDER BY Date
        `);

        // Sales by category
        const categories = await pool.request().query(`
            SELECT 
                p.Category,
                SUM(od.Quantity) AS SoldCount
            FROM OrderDetails od
            JOIN Products p ON od.ProductID = p.ProductID
            JOIN Orders o ON od.OrderID = o.OrderID
            WHERE o.Status != N'Đã hủy'
            GROUP BY p.Category
        `);

        // Top selling products
        const topProducts = await pool.request().query(`
            SELECT TOP 5
                p.Name,
                SUM(od.Quantity) AS Sold
            FROM OrderDetails od
            JOIN Products p ON od.ProductID = p.ProductID
            JOIN Orders o ON od.OrderID = o.OrderID
            WHERE o.Status != N'Đã hủy'
            GROUP BY p.Name
            ORDER BY Sold DESC
        `);

        res.json({
            revenue: revenue.recordset,
            categories: categories.recordset,
            topProducts: topProducts.recordset
        });
    } catch (err) {
        console.log(err);
        res.status(500).json({
            revenue: [],
            categories: [],
            topProducts: []
        });
    }
});

// === SYSTEM CONFIGURATION ===
// API: Get system config
app.get('/api/config', async (req, res) => {
    try {
        let pool = await sql.connect(config);
        const result = await pool.request().query('SELECT * FROM SystemSettings');

        // Convert to object format
        const settings = {};
        result.recordset.forEach(row => {
            settings[row.Key] = row.Value;
        });

        res.json(settings);
    } catch (err) {
        console.log(err);
        // Return defaults if table doesn't exist
        res.json({ LogoText: 'CK', LogoSubText: 'FASHION', BannerUrl: '' });
    }
});

// API: Update system config
app.post('/api/config/update', async (req, res) => {
    const { logoText, logoSubText, bannerUrl } = req.body;
    try {
        let pool = await sql.connect(config);

        // Update each setting (UPSERT logic)
        if (logoText !== undefined) {
            await pool.request()
                .input('val', sql.NVarChar, logoText)
                .query(`
                    IF EXISTS (SELECT 1 FROM SystemSettings WHERE [Key] = 'LogoText')
                        UPDATE SystemSettings SET [Value] = @val WHERE [Key] = 'LogoText'
                    ELSE
                        INSERT INTO SystemSettings ([Key], [Value]) VALUES ('LogoText', @val)
                `);
        }
        if (logoSubText !== undefined) {
            await pool.request()
                .input('val', sql.NVarChar, logoSubText)
                .query(`
                    IF EXISTS (SELECT 1 FROM SystemSettings WHERE [Key] = 'LogoSubText')
                        UPDATE SystemSettings SET [Value] = @val WHERE [Key] = 'LogoSubText'
                    ELSE
                        INSERT INTO SystemSettings ([Key], [Value]) VALUES ('LogoSubText', @val)
                `);
        }
        if (bannerUrl !== undefined) {
            await pool.request()
                .input('val', sql.NVarChar, bannerUrl)
                .query(`
                    IF EXISTS (SELECT 1 FROM SystemSettings WHERE [Key] = 'BannerUrl')
                        UPDATE SystemSettings SET [Value] = @val WHERE [Key] = 'BannerUrl'
                    ELSE
                        INSERT INTO SystemSettings ([Key], [Value]) VALUES ('BannerUrl', @val)
                `);
        }

        res.json({ success: true, message: '✅ Cập nhật cấu hình thành công!' });
    } catch (err) {
        console.log(err);
        res.status(500).json({ success: false, message: 'Lỗi Server' });
    }
});

// API: Check New Orders (Long Polling / Short Polling helper)
app.get('/api/orders/latest', async (req, res) => {
    try {
        let pool = await sql.connect(config);
        const result = await pool.request().query("SELECT MAX(OrderID) as LatestOrder FROM Orders");
        res.json({ success: true, latestOrder: result.recordset[0].LatestOrder || 0 });
    } catch (err) {
        console.log(err);
        res.status(500).json({ success: false });
    }
});

// API: Stats (Profit)
app.get('/api/stats', async (req, res) => {
    try {
        let pool = await sql.connect(config);

        // Calculate Total Revenue (Delivered Orders)
        const revRes = await pool.request().query("SELECT SUM(TotalAmount) as Revenue FROM Orders WHERE Status = N'Đã giao'");
        const revenue = revRes.recordset[0].Revenue || 0;

        // Calculate Total Cost (Delivered Orders)
        const costRes = await pool.request().query(`
            SELECT SUM(p.CostPrice * od.Quantity) as TotalCost
            FROM OrderDetails od
            JOIN Products p ON od.ProductID = p.ProductID
            JOIN Orders o ON od.OrderID = o.OrderID
            WHERE o.Status = N'Đã giao'
        `);
        const totalCost = costRes.recordset[0].TotalCost || 0;

        res.json({ Profit: revenue - totalCost });
    } catch (err) {
        console.log(err);
        res.status(500).json({ Profit: 0 });
    }
});


// 99. API FIX: UPDATE COLOR SEPARATELY (BYPASS LEGACY HANDLERS)
app.put('/api/products/:id/color', async (req, res) => {
    const { color } = req.body;
    const pid = req.params.id;
    console.log(`[DEBUG] Explicit Color Update for #${pid}: ${color}`);
    try {
        let pool = await sql.connect(config);

        // Ensure column exists (redundant check but safe)
        // Update
        await pool.request()
            .input('pid', sql.Int, pid)
            .input('color', sql.NVarChar, color)
            .query("UPDATE ProductVariants SET Color = @color WHERE ProductID = @pid");

        res.json({ success: true, message: "Color updated" });
    } catch (err) {
        console.error(err);
        res.status(500).json({ success: false });
    }
});

const PORT = 5000;
app.listen(PORT, '0.0.0.0', () => {
    console.log(`\n✅ Server đang chạy!`);
    console.log(`👉 Trên máy tính:   http://localhost:${PORT}`);
    
    // Tìm IP Lan
    const { networkInterfaces } = require('os');
    const nets = networkInterfaces();
    for (const name of Object.keys(nets)) {
        for (const net of nets[name]) {
            if (net.family === 'IPv4' && !net.internal) {
                console.log(`👉 Trên điện thoại: http://${net.address}:${PORT}  (Dùng cái này!)`);
            }
        }
    }
    console.log('\n');
});

// Run Init DB
initDB();
