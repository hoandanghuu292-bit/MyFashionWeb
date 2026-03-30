# 📸 Hướng Dẫn Update Product Images vào Database

## ✅ Ảnh đã được tạo và lưu vào `d:\MyFashionWeb\uploads\`

### **4 Ảnh mới:**
1. `product_chino_1768207528670.jpg` - Quần chinos xám than
2. `product_polo_1768207528770.jpg` - Áo polo xanh navy
3. `product_jacket_1768207528774.jpg` - Áo khoác olive green
4. `product_sneakers_1768207528823.jpg` - Giày sneakers trắng

---

## 🔧 Cách Update Database

### **Option A: Sử dụng Admin Panel** (Khuyến nghị)

1. Mở: `http://127.0.0.1:5000/admin.html`
2. Đăng nhập admin
3. Tìm sản phẩm cần update (ví dụ: "Quần Chinos")
4. Click "Sửa"
5. Trong form edit:
   - **ImageURL**: Nhập `/uploads/product_chino_1768207528670.jpg`
   - Click "Cập Nhật"
6. Lặp lại cho các sản phẩm khác

---

### **Option B: Direct SQL Query**

Chạy trong SQLite hoặc code editor:

```sql
-- Update sản phẩm Quần Chinos
UPDATE PRODUCT 
SET image = '/uploads/product_chino_1768207528670.jpg'
WHERE name LIKE '%Quần%' OR name LIKE '%chino%'
LIMIT 1;

-- Update sản phẩm Áo Polo
UPDATE PRODUCT 
SET image = '/uploads/product_polo_1768207528770.jpg'
WHERE name LIKE '%Polo%' OR name LIKE '%áo%'
LIMIT 1;

-- Update sản phẩm Áo Khoác
UPDATE PRODUCT 
SET image = '/uploads/product_jacket_1768207528774.jpg'
WHERE name LIKE '%khoác%' OR name LIKE '%jacket%'
LIMIT 1;

-- Update sản phẩm Giày
UPDATE PRODUCT 
SET image = '/uploads/product_sneakers_1768207528823.jpg'
WHERE name LIKE '%giày%' OR name LIKE '%sneaker%'
LIMIT 1;
```

---

### **Option C: Programmatic Update via Server.js**

Add vào `server.js` (temporary):

```javascript
// Add this endpoint temporarily
app.get('/api/update-images', (req, res) => {
    const updates = [
        { name: '%Quần%', image: '/uploads/product_chino_1768207528670.jpg' },
        { name: '%Polo%', image: '/uploads/product_polo_1768207528770.jpg' },
        { name: '%khoác%', image: '/uploads/product_jacket_1768207528774.jpg' },
        { name: '%giày%', image: '/uploads/product_sneakers_1768207528823.jpg' }
    ];
    
    updates.forEach(u => {
        db.run(
            `UPDATE PRODUCT SET image = ? WHERE name LIKE ? LIMIT 1`,
            [u.image, u.name],
            (err) => {
                if (err) console.error(err);
                else console.log(`Updated ${u.name}`);
            }
        );
    });
    
    res.json({ success: true, message: '4 products updated' });
});
```

Sau đó gọi: `http://127.0.0.1:5000/api/update-images`

---

## 🧪 Test Sau Khi Update

1. **Hard Refresh**: Ctrl + F5
2. Vào trang chủ
3. Kiểm tra ảnh sản phẩm đã hiển thị đúng chưa
4. Click vào sản phẩm để xem ảnh trong Product Detail Modal
5. Verify:
   - ✅ Ảnh hiển thị đúng tỷ lệ 3:4 (không bị méo)
   - ✅ Ảnh load nhanh
   - ✅ Modal layout không bị vỡ

---

## 📝 Mapping Đề Xuất

| Sản phẩm hiện tại | Ảnh mới | Lý do |
|------------------|---------|-------|
| Quần Jeans/Chinos | `product_chino_1768207528670.jpg` | Professional, tỷ lệ 2:3 |
| Áo Polo Nam | `product_polo_1768207528770.jpg` | Flat lay, rõ chi tiết |
| Áo Khoác | `product_jacket_1768207528774.jpg` | Hanging style, sang trọng |
| Giày Sneakers | `product_sneakers_1768207528823.jpg` | Side view chuẩn |

---

## ⚠️ Lưu Ý

1. **Path phải bắt đầu bằng `/uploads/`** (không phải `uploads/`)
2. **File extension là `.jpg`** (mặc dù gốc là PNG, đã rename)
3. **Sau khi update**, restart server hoặc clear cache
4. Nếu ảnh không hiển thị:
   - Check file có tồn tại: `ls d:\MyFashionWeb\uploads\product_chino*`
   - Check permissions: file phải readable
   - Check server.js có serve static files từ `/uploads`

---

## 🎯 Kết Quả Mong Đợi

Sau khi update, trang chủ và product detail sẽ:
- ✅ Hiển thị ảnh chuyên nghiệp thay vì QR code
- ✅ Ảnh có tỷ lệ phù hợp với fashion e-commerce
- ✅ Layout không bị vỡ
- ✅ User experience tốt hơn rất nhiều

---

Nếu cần hỗ trợ thêm, báo mình nhé! 🚀
