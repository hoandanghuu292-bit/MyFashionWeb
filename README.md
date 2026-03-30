# CCMK Fashion Store 🛍️

> **Ứng dụng web thương mại điện tử full-stack** dành cho bán lẻ thời trang — xây dựng bằng Vanilla JavaScript, Node.js/Express và Microsoft SQL Server.

![Trạng thái](https://img.shields.io/badge/trạng%20thái-hoạt%20động-brightgreen)
![Node](https://img.shields.io/badge/node-%3E%3D14.0.0-blue)
![License](https://img.shields.io/badge/license-ISC-lightgrey)

---

## ✨ Giới thiệu

**CCMK Fashion Store** là một nền tảng thương mại điện tử hoàn chỉnh, bao gồm toàn bộ vòng đời mua sắm — từ tìm kiếm sản phẩm, thêm vào giỏ hàng, thanh toán cho đến quản lý đơn hàng. Dự án được thiết kế theo hướng kiến trúc rõ ràng, phân tách trách nhiệm giữa giao diện người dùng (Frontend), API phía server (Backend) và lưu trữ dữ liệu.

> 🗂️ **Điểm nổi bật kỹ thuật:** Dự án đã được **refactor** từ một file HTML khổng lồ (~1.400 dòng JS nhúng thẳng vào `<script>`) thành codebase gọn gàng, dễ bảo trì — thể hiện tư duy kỹ thuật chuyên nghiệp.

---

## 🔑 Tính năng chính

### Giao diện cửa hàng
- 🏠 **Trang chủ** với banner video, lưới sản phẩm mới & tải thêm vô hạn
- 🔍 **Tìm kiếm sản phẩm** thời gian thực (debounce)
- 🗂️ **Duyệt theo danh mục** với bộ lọc nâng cao (khoảng giá, màu sắc, sắp xếp)
- 📦 **Trang chi tiết sản phẩm** — carousel ảnh (Swiper.js), hướng dẫn chọn size, chọn biến thể (màu/size), hiển thị tồn kho & lượt xem thực
- ❤️ **Danh sách yêu thích (Wishlist)** — lưu sản phẩm qua các phiên truy cập

### Giỏ hàng & Thanh toán
- 🛒 **Giỏ hàng thường trực** — lưu vào `localStorage`, đồng bộ tức thì trên toàn bộ trang
- 🎟️ **Hệ thống mã giảm giá (Voucher)** — kiểm tra và áp dụng qua API
- 💳 **Luồng thanh toán** — hỗ trợ đặt hàng không cần đăng nhập (Guest Checkout)
- 📦 **Quản lý tồn kho** — kiểm tra số lượng tồn kho phía server trước khi xác nhận đơn hàng

### Tài khoản người dùng
- 🔐 **Xác thực** — Đăng ký, Đăng nhập, phiên làm việc lưu ở `localStorage`
- 👤 **Trang cá nhân** — cập nhật thông tin, xem lịch sử đơn hàng
- 🔁 **Yêu cầu trả hàng/hoàn tiền**

### Bảng quản trị (Admin)
- 📊 **Thống kê** — biểu đồ doanh thu, phân phối danh mục, sản phẩm bán chạy (Chart.js)
- 🛠️ **Quản lý sản phẩm** — thêm/sửa/xóa sản phẩm kèm upload ảnh (`multer`)
- 📋 **Quản lý đơn hàng** — xem và cập nhật trạng thái đơn hàng
- 🏷️ **Quản lý mã giảm giá**

---

## 🏗️ Kiến trúc & Công nghệ

| Tầng | Công nghệ |
|---|---|
| **Giao diện (Frontend)** | HTML5, Vanilla JavaScript (ES6+), CSS3 |
| **Thư viện UI** | Swiper.js (carousel), Toastify.js (thông báo), Chart.js (biểu đồ admin), Font Awesome 6 |
| **Backend** | Node.js, Express.js v5 |
| **Cơ sở dữ liệu** | Microsoft SQL Server (qua thư viện `mssql`) |
| **Xác thực** | bcrypt (băm mật khẩu) |
| **Upload file** | multer |

### Cấu trúc thư mục

```
MyFashionWeb/
├── index.html           # Trang chủ (SPA-style, chuyển view bằng JS)
├── admin.html           # Bảng quản trị
├── cart.html            # Giỏ hàng & thanh toán
├── profile.html         # Trang cá nhân & lịch sử đơn hàng
├── wishlist.html        # Danh sách yêu thích
├── login.html           # Đăng nhập / Đăng ký
├── contact.html         # Liên hệ
│
├── js/
│   └── main.js          # Toàn bộ logic giao diện (giỏ hàng, bộ lọc, modal, UI)
│
├── style-premium.css    # Hệ thống thiết kế chính & component
├── style-vame-pdp.css   # Trang chi tiết sản phẩm
├── style-uniqlo.css     # Layout & lưới sản phẩm
│
├── server.js            # Backend Express — REST API & kết nối Database
├── config.js            # Cấu hình runtime (logo, banner lấy từ API)
├── seed_data.js         # Script khởi tạo dữ liệu mẫu
│
├── uploads/             # Thư mục lưu ảnh sản phẩm (multer)
└── package.json
```

---

## 🚀 Hướng dẫn cài đặt & chạy

### Yêu cầu hệ thống
- **Node.js** phiên bản 14 trở lên
- **Microsoft SQL Server** (local hoặc Azure)
- **SQL Server Management Studio (SSMS)** — khuyến nghị

### Bước 1: Tải về & cài thư viện

```bash
git clone <đường-link-repo>
cd MyFashionWeb
npm install
```

### Bước 2: Cấu hình Database

Mở file `server.js` và cập nhật phần cấu hình kết nối Database tại đầu file:

```javascript
const config = {
    user: 'sa',
    password: 'MẬT_KHẨU_CỦA_BẠN',  // ← Thay đổi tại đây
    server: '127.0.0.1',
    database: 'FashionShop',
    options: {
        encrypt: false,
        trustServerCertificate: true
    }
};
```

Trên SSMS, tạo một database mới tên **`FashionShop`**. Server sẽ **tự động tạo toàn bộ bảng** trong lần chạy đầu tiên.

### Bước 3: Khởi động server

```bash
npm start
# hoặc
node server.js
```

Khi thành công, Terminal sẽ hiển thị:

```
✅ Server đang chạy!
👉 Trên máy tính:   http://localhost:5000
```

### Bước 4: Mở trình duyệt

Truy cập **http://localhost:5000**

> ⚠️ **Lưu ý:** Không dùng VS Code Live Server (port 5500) cho dự án này. Frontend gọi API tới port `5000` — cần chạy qua Express server để hoạt động đầy đủ.

---

## 🔒 Bảo mật

| Vấn đề | Cách xử lý |
|---|---|
| **Lưu trữ mật khẩu** | Mật khẩu được băm bằng `bcrypt` (10 salt rounds) — không bao giờ lưu plain text |
| **Chống tấn công XSS** | Toàn bộ nội dung HTML động đều qua hàm `escapeHtml()` để làm sạch data người dùng (ví dụ: tên sản phẩm trong giỏ hàng) |
| **Chống SQL Injection** | Mọi truy vấn Database đều dùng Parameterized Statement qua thư viện `mssql` |
| **Kiểm tra tồn kho** | Số lượng tồn kho được kiểm tra **phía server** trước khi trừ hàng — giao diện người dùng không thể bỏ qua giới hạn kho |

---

## 🐛 Xử lý lỗi thường gặp

| Lỗi | Nguyên nhân | Cách sửa |
|---|---|---|
| `Cannot find module` | Chưa cài thư viện | Chạy `npm install` |
| `ECONNREFUSED :5000` | Backend chưa khởi động | Chạy `node server.js` |
| `Login failed for user 'sa'` | Sai mật khẩu Database | Cập nhật `password` trong `server.js` |
| `Cannot open database 'FashionShop'` | Chưa tạo Database | Vào SSMS tạo database `FashionShop` |
| Số lượng giỏ hàng không cập nhật | Cache `localStorage` cũ | Mở DevTools (F12) → Application → Clear Storage |

---

## 📌 Ghi chú kỹ thuật — Quá trình Refactor

Dự án đã trải qua một đợt cải thiện chất lượng mã nguồn đáng kể:

- **Trước:** ~1.400 dòng JavaScript nhúng trực tiếp dưới dạng các khối `<script>` bên trong `index.html`
- **Sau:** Toàn bộ logic được tách ra `js/main.js`, giữ `index.html` chỉ chứa HTML thuần

**Kết quả đạt được:**
- ✅ Cải thiện đáng kể khả năng đọc và bảo trì code
- ✅ Phân tách rõ ràng giữa cấu trúc (HTML) và logic (JavaScript)
- ✅ Dễ dàng tìm và sửa lỗi hơn so với cấu trúc cũ

> 💡 Quyết định kỹ thuật: Chọn giữ nguyên 1 file `js/main.js` thay vì tách nhiều module — vì dự án dùng Vanilla JS thuần (không có công cụ build như Webpack/Vite), tách file sẽ làm đứt gãy các biến Global Scope mà các component dùng chung.

---

## 📄 Giấy phép

ISC — Dự án mang tính học tập và tham khảo.
