// --- HELPER SECURITY ---
        function escapeHtml(text) {
            if (!text) return "";
            return text
                .replace(/&/g, "&amp;")
                .replace(/</g, "&lt;")
                .replace(/>/g, "&gt;")
                .replace(/"/g, "&quot;")
                .replace(/'/g, "&#039;");
        }

        // --- CẤU TRÚC MENU ---
        const menuStructure = {
            'Nữ': [
                { title: "ÁO NỮ", items: ["Áo thun", "Áo sơ mi", "Áo khoác", "Áo Len"] },
                { title: "QUẦN & VÁY", items: ["Quần Jean", "Quần Tây", "Shorts", "Chân váy", "Đầm"] },
                { title: "PHỤ KIỆN", items: ["Giày", "Túi", "Mũ", "Trang sức"] }
            ],
            'Nam': [
                { title: "ÁO NAM", items: ["Áo khoác", "Áo thun", "Polo", "Sơ mi"] },
                { title: "QUẦN NAM", items: ["Quần Jean", "Quần Tây", "Kaki", "Shorts"] },
                { title: "PHỤ KIỆN", items: ["Giày", "Thắt lưng", "Ví"] }
            ]
        };

        // HÀM VẼ MENU
        function renderStructuredMenu() {
            const containerNu = document.getElementById('menu-nu-render');
            if (containerNu) {
                let html = '';
                menuStructure['Nữ'].forEach(group => {
                    html += `<div class="mm-column"><h4>${group.title}</h4>`;
                    group.items.forEach(item => {
                        html += `<a class="mm-link" onclick="switchView('Nữ', '${item}')">${item}</a>`;
                    });
                    html += `</div>`;
                });
                containerNu.innerHTML = html;
            }

            const containerNam = document.getElementById('menu-nam-render');
            if (containerNam) {
                let html = '';
                menuStructure['Nam'].forEach(group => {
                    html += `<div class="mm-column"><h4>${group.title}</h4>`;
                    group.items.forEach(item => {
                        html += `<a class="mm-link" onclick="switchView('Nam', '${item}')">${item}</a>`;
                    });
                    html += `</div>`;
                });
                containerNam.innerHTML = html;
            }
        }

        renderStructuredMenu();

        // --- BIẾN TOÀN CỤC ---
        let allProducts = [], searchData = [], cart = JSON.parse(localStorage.getItem('cart')) || [], currentUser = JSON.parse(localStorage.getItem('user'));

        let currentViewingProduct = null, selectedSize = null, currentPage = 1, selectedRating = 0;
        let currentVariantStock = 0; // Biến lưu stock của size đang chọn
        let currentFilters = { minPrice: 0, maxPrice: Infinity };
        let selectedColor = 'all'; // Color filter
        let searchTimeout; // Debounce timer

        updateCartIcon();
        checkLoginUI();
        fetchProducts(1);
        renderRecentlyViewed(); // Load recently viewed
        fetch(`${API_CONFIG.BASE_URL}/api/products?limit=1000`).then(r => r.json()).then(data => { searchData = data; }).catch(e => console.error('Lỗi load search data:', e));

        // Debounce search function
        function debouncedSearch() {
            clearTimeout(searchTimeout);
            searchTimeout = setTimeout(() => {
                searchProduct();
            }, 500); // Đợi 500ms sau khi user ngừng gõ
        }

        // HÀM TẢI SẢN PHẨM (với Error Handling + Retry)
        async function fetchProducts(page, retryCount = 0) {
            const btn = document.getElementById('load-more-btn');
            const spinner = document.getElementById('loading-spinner');

            if (btn) {
                btn.innerText = "Đang tải...";
                btn.disabled = true;
            }

            try {
                const res = await fetch(`${API_CONFIG.BASE_URL}/api/products?page=${page}&limit=8`);
                if (!res.ok) throw new Error("Lỗi kết nối Server");
                const data = await res.json();

                if (spinner) spinner.style.display = 'none';

                if (btn) {
                    btn.innerText = "XEM THÊM";
                    btn.disabled = false;
                    if (data.length === 0) {
                        btn.style.display = 'none';
                        return;
                    }
                }

                allProducts = allProducts.concat(data);
                const container = document.getElementById('home-products') || document.getElementById('product-list');

                if (container) {
                    renderProducts(data, container, page === 1);
                }
            } catch (e) {
                console.error("❌ Lỗi tải sản phẩm:", e);

                // Retry logic
                if (retryCount < 3) {
                    console.log(`⚠️ Thử lại lần ${retryCount + 1}/3...`);
                    setTimeout(() => fetchProducts(page, retryCount + 1), 2000);
                    return;
                }

                // Hiển thị lỗi cho user
                if (spinner) {
                    spinner.innerHTML = `
                        <div style="text-align:center; padding:50px; color:#e74c3c">
                            <i class="fa-solid fa-exclamation-triangle" style="font-size:40px; margin-bottom:15px"></i>
                            <p style="font-weight:bold">Không thể tải sản phẩm</p>
                            <p style="font-size:14px; color:#666">Vui lòng kiểm tra kết nối mạng hoặc khởi động server</p>
                            <button onclick="location.reload()" style="margin-top:15px; padding:10px 20px; background:#ed1c24; color:white; border:none; cursor:pointer; border-radius:5px">
                                <i class="fa-solid fa-refresh"></i> Thử lại
                            </button>
                        </div>
                    `;
                }

                if (btn) {
                    btn.innerText = "Thử lại";
                    btn.disabled = false;
                }
            }
        }

        function renderProducts(arr, container, isNew) {
            if (isNew) container.innerHTML = '';
            if (arr.length === 0) { container.innerHTML = '<p style="text-align:center">Không tìm thấy sản phẩm</p>'; return; }
            arr.forEach(p => {
                const stars = renderStars(p.AvgRating, p.ReviewCount);
                // XSS FIX: escapeHtml(p.Name)
                container.innerHTML += `<div class="card" onclick="viewProductDetail(${p.ProductID})"><div class="image-wrapper"><img src="${p.ImageURL}" onerror="this.src='https://via.placeholder.com/300'"></div><div class="card-info"><span class="category-tag">${p.SubCategory || 'Fashion'}</span><h3>${escapeHtml(p.Name)}</h3><div class="price">${p.Price.toLocaleString()} đ</div><div style="font-size:12px; margin-top:5px">${stars}</div></div></div>`;
            });
        }

        function renderStars(r, c) {
            if (!r) return '';
            let h = '<span style="color:gold">';
            for (let i = 1; i <= 5; i++) h += (i <= r) ? '<i class="fa-solid fa-star"></i>' : '<i class="fa-regular fa-star" style="color:#ccc"></i>';
            return h + `</span> <span style="color:#999">(${c})</span>`;
        }

        // HÀM CHUYỂN VIEW + LỌC
        function checkLoginUI() {
            const user = JSON.parse(localStorage.getItem('user'));
            const loginBtn = document.getElementById('login-btn');
            const userBtn = document.getElementById('user-btn');
            if (user) { loginBtn.style.display = 'none'; userBtn.style.display = 'flex'; }
            else { loginBtn.style.display = 'flex'; userBtn.style.display = 'none'; }
        }

        // === RECENTLY VIEWED FUNCTIONS ===
        function trackView(productId) {
            let viewed = JSON.parse(localStorage.getItem('recentlyViewed')) || [];
            viewed = viewed.filter(id => id !== productId);
            viewed.unshift(productId);
            viewed = viewed.slice(0, 6);
            localStorage.setItem('recentlyViewed', JSON.stringify(viewed));
            renderRecentlyViewed();
        }

        async function renderRecentlyViewed() {
            const viewed = JSON.parse(localStorage.getItem('recentlyViewed')) || [];
            const section = document.getElementById('recently-viewed');
            const container = document.getElementById('recently-viewed-products');

            if (viewed.length === 0) {
                if (section) section.style.display = 'none';
                return;
            }

            if (section) section.style.display = 'block';
            if (!container) return;

            container.innerHTML = '';

            for (const id of viewed) {
                try {
                    const res = await fetch(`${API_CONFIG.BASE_URL}/api/products/${id}/full`);
                    const data = await res.json();
                    const p = data.product;

                    const stars = renderStars(p.AvgRating, p.ReviewCount || 0);
                    container.innerHTML += `
                        <div class="card" onclick="viewProductDetail(${p.ProductID})">
                            <div class="image-wrapper">
                                <img src="${p.ImageURL}" onerror="this.src='https://via.placeholder.com/300'">
                            </div>
                            <div class="card-info">
                                <span class="category-tag">${p.SubCategory || 'Fashion'}</span>
                                <h3>${escapeHtml(p.Name)}</h3>
                                <div class="price">${p.Price.toLocaleString()} đ</div>
                                <div style="font-size:12px; margin-top:5px">${stars}</div>
                            </div>
                        </div>
                    `;
                } catch (e) {
                    console.error('Error loading recently viewed:', e);
                }
            }
        }
        function switchView(cat, sub) {
            const home = document.getElementById('home-view');
            const catView = document.getElementById('category-view');
            const header = document.getElementById('main-header');

            if (cat === 'Home' || (cat === 'All' && sub === 'All')) {
                home.style.display = 'block';
                catView.style.display = 'none';
                header.classList.remove('white-bg');
                window.scrollTo(0, 0);
            } else {
                home.style.display = 'none';
                catView.style.display = 'block';
                header.classList.add('white-bg');

                // ✅ CLEAR SEARCH INPUT
                const searchInput = document.getElementById('header-search-input');
                if (searchInput) searchInput.value = '';

                // RESET FILTERS - KIỂM TRA NẾU ELEMENT TỒN TẠI
                const priceMinEl = document.getElementById('price-min');
                const priceMaxEl = document.getElementById('price-max');
                const rating4El = document.getElementById('rating-4');
                const rating3El = document.getElementById('rating-3');
                const sortEl = document.getElementById('sort-option');
                const priceDisplayEl = document.getElementById('price-display');

                if (priceMinEl) priceMinEl.value = 0;
                if (priceMaxEl) priceMaxEl.value = 10000000;
                if (rating4El) rating4El.checked = false;
                if (rating3El) rating3El.checked = false;
                if (sortEl) sortEl.value = 'newest';
                if (priceDisplayEl) priceDisplayEl.innerText = 'Tất cả';

                document.querySelectorAll('.price-segment-btn').forEach(btn => {
                    btn.classList.remove('active');
                    if (btn.textContent.trim() === 'Tất cả') btn.classList.add('active');
                });

                currentFilters.category = cat;
                currentFilters.subCategory = sub === 'All' ? null : sub;

                document.getElementById('cat-title').innerText = cat.toUpperCase();
                const catHeaderEl = document.getElementById('cat-header');
                if (catHeaderEl) catHeaderEl.innerText = sub === 'All' ? `Tất cả ${cat.toLowerCase()}` : sub;

                const sidebar = document.getElementById('sidebar-filters');
                let html = `<a onclick="switchView('${cat}', 'All')" class="${sub === 'All' ? 'active' : ''}">✨ Xem tất cả</a>`;

                if (menuStructure[cat]) {
                    menuStructure[cat].forEach(grp => {
                        grp.items.forEach(item => {
                            if (item.includes('✨')) return;
                            html += `<a onclick="switchView('${cat}', '${item}')" class="${sub === item ? 'active' : ''}">${item}</a>`;
                        });
                    });
                }
                sidebar.innerHTML = html;

                // LỌC DỮ LIỆU THEO CATEGORY
                let source = searchData.length > 0 ? searchData : allProducts;
                let filtered = [];

                if (sub === 'All') {
                    filtered = source.filter(p => p.Category === cat);
                } else {
                    filtered = source.filter(p => {
                        if (p.Category !== cat) return false;
                        if (!p.SubCategory) return false;
                        const subCatNorm = (p.SubCategory || '').trim().toLowerCase();
                        const searchNorm = (sub || '').trim().toLowerCase();
                        return subCatNorm === searchNorm;
                    });
                }

                // ✅ RESET & SAVE FILTERED DATA
                window.filteredCategoryData = filtered;

                // VẼ SẢN PHẨM NGAY
                renderProducts(filtered, document.getElementById('category-products'), true);
                window.scrollTo(0, 0);
            }
        }

        // HÀM PHÂN KHÚC GIÁ
        function setPriceRange(min, max) {
            // Nếu min hoặc max là null thì reset filter
            if (min === null || max === null) {
                document.getElementById('price-min').value = 0;
                document.getElementById('price-max').value = 10000000;
            } else {
                document.getElementById('price-min').value = min;
                document.getElementById('price-max').value = max;
            }
            applyFilters();
        }

        function resetFilter() {
            currentFilters.minPrice = 0;
            currentFilters.maxPrice = Infinity;
            applyFilters();
        }



        // ===== HÀM LỌC NÂNG CAO =====
        // HÀM LỌC (PRICE + COLOR + SORT)
        function applyFilters() {
            let source = window.filteredCategoryData || searchData || allProducts;
            const minPrice = parseInt(document.getElementById('price-min').value) || 0;
            const maxPrice = parseInt(document.getElementById('price-max').value) || 10000000;
            const sortOption = document.getElementById('sort-option').value;

            let filtered = source.filter(p => p.Price >= minPrice && p.Price <= maxPrice);

            // Filter by color
            if (selectedColor !== 'all') {
                filtered = filtered.filter(p => {
                    const pColor = (p.Color || '').toLowerCase().trim();
                    const sColor = selectedColor.toLowerCase().trim();
                    return pColor === sColor;
                });
            }

            if (sortOption === 'price-asc') filtered.sort((a, b) => a.Price - b.Price);
            else if (sortOption === 'price-desc') filtered.sort((a, b) => b.Price - a.Price);
            else if (sortOption === 'rating') filtered.sort((a, b) => (b.AvgRating || 0) - (a.AvgRating || 0));
            else filtered.sort((a, b) => b.ProductID - a.ProductID);

            renderProducts(filtered, document.getElementById('category-products'), true);
        }

        // Color Filter Function
        function filterByColor(color) {
            selectedColor = color;

            // Update UI - highlight selected
            document.querySelectorAll('.color-btn').forEach(btn => {
                if (btn.dataset.color === color) {
                    btn.style.transform = 'scale(1.1)';
                    btn.style.boxShadow = '0 0 0 3px #ed1c24';
                } else {
                    btn.style.transform = 'scale(1)';
                    btn.style.boxShadow = 'none';
                }
            });

            applyFilters();
        }

        function resetFilters() {
            document.getElementById('price-min').value = 0;
            document.getElementById('price-max').value = 10000000;
            document.getElementById('rating-4').checked = false;
            document.getElementById('rating-3').checked = false;
            document.getElementById('sort-option').value = 'newest';
            applyFilters();
        }

        // HÀM KHÁC (GỬ NGUYÊN)
        function loadMore() { currentPage++; fetchProducts(currentPage); }
        // === RECENTLY VIEWED FUNCTIONS ===
        function trackView(productId) {
            let viewed = JSON.parse(localStorage.getItem('recentlyViewed')) || [];
            viewed = viewed.filter(id => id !== productId); // Remove if exists
            viewed.unshift(productId); // Add to top
            viewed = viewed.slice(0, 6); // Limit to 6
            localStorage.setItem('recentlyViewed', JSON.stringify(viewed));
            renderRecentlyViewed(); // Update UI immediately if visible
        }

        async function renderRecentlyViewed() {
            const viewed = JSON.parse(localStorage.getItem('recentlyViewed')) || [];
            const container = document.getElementById('recently-viewed');
            const list = document.getElementById('recently-viewed-products');

            if (viewed.length === 0) {
                container.style.display = 'none';
                return;
            }

            container.style.display = 'block';
            list.innerHTML = '';

            for (const id of viewed) {
                try {
                    // Determine if we have the full product data available in memory or need fetch
                    // Optimization: Try finding in allProducts first
                    let p = allProducts.find(x => x.ProductID == id);

                    if (!p) {
                        const res = await fetch(`/api/products/${id}/full`);
                        const data = await res.json();
                        p = data.product;
                    }

                    if (p) {
                        list.innerHTML += `
                        <div class="card" onclick="viewProductDetail(${p.ProductID})" style="cursor:pointer; transition:transform 0.2s;">
                            <div class="image-wrapper" style="height:250px; overflow:hidden;">
                                <img src="${p.ImageURL}" onerror="this.src='https://via.placeholder.com/300'" style="width:100%; height:100%; object-fit:cover;">
                            </div>
                            <div class="card-info" style="padding:10px;">
                                <h3 style="font-size:14px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${p.Name}</h3>
                                <div class="price" style="font-weight:bold; color:#ed1c24;">${p.Price.toLocaleString()} đ</div>
                            </div>
                        </div>
                    `;
                    }
                } catch (e) { console.error(e); }
            }
        }

        // Call on load
        window.addEventListener('DOMContentLoaded', renderRecentlyViewed);

        // UNIFY Modal Function Name
        function openProductModal(id) { viewProductDetail(id); }

        function viewProductDetail(id) {
            let source = searchData.length > 0 ? searchData : allProducts;
            const p = source.find(x => x.ProductID === id);
            if (!p) return; // Should fetch if not found, but kept simple for now

            currentViewingProduct = p;
            selectedSize = null;
            trackView(p.ProductID);
            selectedRating = 0;

            // 1. POPULATE STATIC DATA
            // Note: Main image is now handled by Swiper gallery below
            document.getElementById('pm-title').innerText = p.Name;

            // Breadcrumb
            document.getElementById('pm-crumb-name').innerText = p.Name;

            // Price Formatting
            const price = p.Price;
            const fakeOldPrice = price * 1.3; // Simulate 30% markup
            document.getElementById('pm-price').innerText = price.toLocaleString('vi-VN') + ' đ';
            document.getElementById('pm-old-price').innerText = Math.round(fakeOldPrice).toLocaleString('vi-VN') + ' đ';

            // Social Proof - REMOVED (element no longer exists)
            // const viewers = Math.floor(Math.random() * (40 - 10 + 1)) + 10;
            // document.getElementById('pm-view-count').innerText = viewers;

            document.getElementById('pm-desc').innerText = p.Description || "Mô tả đang cập nhật.";

            // 2. FETCH VARIANTS & IMAGES
            const c = document.getElementById('size-container');
            const colorC = document.getElementById('color-container');

            c.innerHTML = '<span style="color:#999; font-size:13px;">Đang tải tùy chọn...</span>';
            colorC.innerHTML = '';

            fetch(`/api/products/${id}/full`)
                .then(r => r.json())
                .then(data => {
                    const variants = data.variants;
                    const images = data.images;
                    window.currentVariants = variants; // Store for filtering

                    // A. RENDER COLORS (Professional Swatches)
                    const uniqueColors = [...new Set(variants.map(v => v.Color))].filter(c => c);
                    colorC.innerHTML = '';

                    if (uniqueColors.length > 0) {
                        uniqueColors.forEach((color, index) => {
                            const colorCode = getColorCode(color);
                            // If white/cream, add border
                            const isLight = ['Trắng', 'White', 'Be', 'Vàng', 'Kem'].includes(color);

                            colorC.innerHTML += `
                                <div class="color-swatch-pro ${index === 0 ? 'selected' : ''}" 
                                     onclick="selectDetailColor(this, '${color}')"
                                     title="${color}">
                                     <div class="color-swatch-inner" style="background-color:${colorCode};"></div>
                                </div>`;
                        });
                        // Select first color by default
                        selectDetailColor(colorC.children[0], uniqueColors[0], false);
                        // Show color section
                        colorC.parentElement.style.display = 'block';
                    } else {
                        // No colors, hide color section entirely
                        colorC.parentElement.style.display = 'none';
                        // Just show all sizes
                        renderSizeOptions(variants);
                    }


                    // B. RENDER GALLERY - SWIPER FULL-WIDTH SLIDER
                    const swiperWrapper = document.getElementById('swiper-slides');

                    if (images && images.length > 0) {
                        // Build Swiper slides
                        swiperWrapper.innerHTML = '';
                        images.forEach((img, idx) => {
                            swiperWrapper.innerHTML += `
                                <div class="swiper-slide">
                                    <img src="${img}" alt="Product view ${idx + 1}" onclick="openImageLightbox('${img}')">
                                </div>
                            `;
                        });

                        // Initialize or reinitialize Swiper
                        if (window.productSwiper) {
                            window.productSwiper.destroy(true, true);
                        }

                        window.productSwiper = new Swiper('.product-swiper', {
                            loop: images.length > 1,
                            slidesPerView: 1,
                            spaceBetween: 0,
                            grabCursor: true,
                            pagination: {
                                el: '.swiper-pagination',
                                clickable: true,
                            },
                            navigation: {
                                nextEl: '.swiper-button-next',
                                prevEl: '.swiper-button-prev',
                            },
                            touchRatio: 1,
                            touchAngle: 45,
                        });
                    }
                })
                .catch(e => {
                    console.error(e);
                    c.innerHTML = 'Lỗi kết nối.';
                });

            // Reset UI States
            document.querySelectorAll('#star-rating-selector i').forEach(i => i.classList.replace('fa-solid', 'fa-regular'));
            document.getElementById('review-comment').value = '';
            loadProductStats(id); // Load Social Proof data
            loadUrgencyCues(currentViewingProduct); // Load Urgency Cues (Stock/Viewers)
            loadReviews(id);
            loadRelatedProducts(id); // from my memory/previous context
            updateCartBadge(); // Ensure cart badge is synced
            document.getElementById('product-modal').style.display = 'block';
            updateWishlistButtonState();
            document.body.style.overflow = 'hidden';
        }

        // Load Product Statistics (Social Proof)
        async function loadProductStats(productId) {
            try {
                const response = await fetch(`/api/products/${productId}/stats`);
                const stats = await response.json();

                const ratingBar = document.getElementById('product-rating-bar');
                const starsDisplay = document.getElementById('rating-stars-display');
                const ratingCountLink = document.getElementById('rating-count-link');
                const soldCountDisplay = document.getElementById('sold-count-display');

                // Only show if there's data
                if (stats.reviewCount > 0 || stats.soldCount > 0) {
                    ratingBar.style.display = 'flex';

                    // Render stars
                    const avgRating = stats.avgRating || 0;
                    const fullStars = Math.floor(avgRating);
                    const hasHalfStar = (avgRating % 1) >= 0.5;
                    const emptyStars = 5 - fullStars - (hasHalfStar ? 1 : 0);

                    let starsHTML = '';
                    // Full stars
                    for (let i = 0; i < fullStars; i++) {
                        starsHTML += '<i class="fa-solid fa-star"></i>';
                    }
                    // Half star
                    if (hasHalfStar) {
                        starsHTML += '<i class="fa-solid fa-star-half-stroke"></i>';
                    }
                    // Empty stars
                    for (let i = 0; i < emptyStars; i++) {
                        starsHTML += '<i class="fa-regular fa-star"></i>';
                    }
                    // Rating score
                    starsHTML += `<span class="rating-score">${avgRating.toFixed(1)}</span>`;

                    starsDisplay.innerHTML = starsHTML;

                    // Review count
                    ratingCountLink.textContent = `(${stats.reviewCount} đánh giá)`;

                    // Sold count
                    if (stats.soldCount > 0) {
                        // Format number with K suffix if > 1000
                        const soldText = stats.soldCount >= 1000
                            ? `${(stats.soldCount / 1000).toFixed(1)}k`
                            : stats.soldCount;
                        soldCountDisplay.textContent = `• ${soldText} đã bán`;
                    } else {
                        soldCountDisplay.style.display = 'none';
                    }
                } else {
                    // Hide if no data
                    ratingBar.style.display = 'none';
                }

            } catch (error) {
                console.error('Error loading product stats:', error);
                document.getElementById('product-rating-bar').style.display = 'none';
            }
        }

        // Load Urgency Cues (Stock & Data)
        function loadUrgencyCues(product) {
            const urgencyBar = document.getElementById('urgency-bar');
            const stockCount = document.getElementById('stock-count');
            const viewCountText = document.getElementById('view-count-text');
            const stockMessage = document.getElementById('stock-message');

            if (!urgencyBar) return;

            urgencyBar.style.display = 'flex';

            // 1. Stock Logic
            // Lấy tổng stock từ product object (nếu có cột Quantity)
            // Nếu không có, giả định số lượng thấp để tạo urgency
            const stock = product.Quantity !== undefined ? product.Quantity : Math.floor(Math.random() * 20) + 1;

            stockCount.innerText = stock;

            // Đổi màu nếu stock thấp
            if (stock < 10) {
                stockMessage.style.color = '#d32f2f'; // Red for urgency
                stockMessage.innerHTML = `<i class="fa-solid fa-fire-flame-curved"></i> <span>Chỉ còn <b>${stock}</b> sản phẩm</span>`;
            } else {
                stockMessage.style.color = '#2e7d32'; // Green for safe stock
                stockMessage.innerHTML = `<i class="fa-solid fa-box-open"></i> <span>Còn <b>${stock}</b> sản phẩm</span>`;
            }

            // 2. View Count Logic (Simulated)
            const viewers = Math.floor(Math.random() * (50 - 15 + 1)) + 15;
            viewCountText.innerText = `${viewers} người đang xem`;
        }

        // Feature 1: Buy Now - Add to cart and redirect to checkout
        function buyNow() {
            // Validate selections
            if (!selectedColorVariant) {
                Toastify({
                    text: "Vui lòng chọn màu sắc!",
                    duration: 3000,
                    backgroundColor: "#e74c3c"
                }).showToast();
                return;
            }

            if (!selectedSize) {
                Toastify({
                    text: "Vui lòng chọn kích thước!",
                    duration: 3000,
                    backgroundColor: "#e74c3c"
                }).showToast();
                return;
            }

            // Get quantity
            const qty = parseInt(document.getElementById('quantity-input').value) || 1;

            // Get cart from localStorage
            let cart = JSON.parse(localStorage.getItem('cart') || '[]');

            // Check if product variant already in cart
            const existingIndex = cart.findIndex(item =>
                item.productId === currentViewingProduct.ProductID &&
                item.color === selectedColorVariant &&
                item.size === selectedSize
            );

            if (existingIndex !== -1) {
                // Update quantity
                cart[existingIndex].quantity += qty;
            } else {
                // Add new item
                const productName = document.getElementById('pm-title').innerText;
                const productPrice = document.getElementById('pm-price').innerText.replace(/[^\d]/g, '');
                const productImage = currentViewingProduct.ImageURL;

                cart.push({
                    productId: currentViewingProduct.ProductID,
                    Name: productName,
                    Price: parseInt(productPrice),
                    color: selectedColorVariant,
                    size: selectedSize,
                    quantity: qty,
                    ImageURL: productImage  // Match cart.html expected field name
                });
            }

            // Save cart
            localStorage.setItem('cart', JSON.stringify(cart));

            // Update cart count in header
            if (typeof updateCartCount === 'function') {
                updateCartCount();
            }

            // Show success toast
            Toastify({
                text: `✅ Đã thêm ${qty} sản phẩm vào giỏ hàng!`,
                duration: 2000,
                backgroundColor: "#27ae60"
            }).showToast();

            // Close modal and redirect
            setTimeout(() => {
                document.getElementById('product-modal').style.display = 'none';
                document.body.style.overflow = 'auto';
                window.location.href = '/cart.html';
            }, 500);
        }

        /* --- HELPER FUNCTIONS --- */
        // Expanded COLOR_MAP for better color accuracy
        function getColorCode(name) {
            const map = {
                // Basics
                'Trắng': '#FFFFFF',
                'Đen': '#000000',
                'Xám': '#808080',
                'Xám Đậm': '#4A4A4A',
                'Xám Nhạt': '#D3D3D3',

                // Warm colors
                'Đỏ': '#E74C3C',
                'Cam': '#FF6B35',
                'Vàng': '#F1C40F',
                'Hồng': '#FF69B4',
                'Hồng Pastel': '#FFB6C1',

                // Cool colors
                'Xanh dương': '#3498DB',
                'Xanh navy': '#001F3F',
                'Xanh lá': '#27AE60',
                'Xanh mint': '#98D8C8',
                'Xanh Rêu': '#5F6A6A',
                'Tím': '#9B59B6',

                // Neutrals
                'Nâu': '#8B4513',
                'Be': '#F5F5DC',
                'Kem': '#FFFDD0'
            };
            return map[name] || '#CCCCCC'; // Default gray for unknown colors
        }

        function selectDetailColor(el, color, manual = true) {
            if (manual && el) {
                document.querySelectorAll('.color-swatch-pro').forEach(b => b.classList.remove('selected'));
                el.classList.add('selected');
            }
            selectedColorVariant = color;
            // Filter sizes for this color
            if (window.currentVariants) {
                const filtered = window.currentVariants.filter(v => v.Color === color);
                renderSizeOptions(filtered);
            }
        }

        function renderSizeOptions(filteredVariants) {
            const c = document.getElementById('size-container');
            c.className = 'size-options'; // Set correct class
            c.innerHTML = '';

            if (!filteredVariants || filteredVariants.length === 0) {
                c.innerHTML = '<span style="color:#999">Hết hàng</span>';
                return;
            }

            // Sort sizes S, M, L, XL
            const sizeOrder = ['S', 'M', 'L', 'XL', 'XXL', '28', '29', '30', '31', '32'];
            filteredVariants.sort((a, b) => {
                return sizeOrder.indexOf(a.Size) - sizeOrder.indexOf(b.Size);
            });

            filteredVariants.forEach(v => {
                const stock = v.Stock || 0;
                const isOutOfStock = stock <= 0;
                const disabledClass = isOutOfStock ? 'disabled' : '';

                // Determine stock status
                let stockClass, stockIcon, stockText;
                if (stock === 0) {
                    stockClass = 'out-of-stock';
                    stockIcon = 'fa-circle-xmark';
                    stockText = 'Hết hàng';
                } else if (stock <= 10) {
                    stockClass = 'low-stock';
                    stockIcon = 'fa-triangle-exclamation';
                    stockText = `Chỉ còn ${stock}`;
                } else {
                    stockClass = 'in-stock';
                    stockIcon = 'fa-check-circle';
                    stockText = 'Còn hàng';
                }

                // Render size button + stock indicator
                c.innerHTML += `
                    <div class="size-option-wrapper">
                        <button class="size-option-pro ${disabledClass}" 
                                data-size="${v.Size}"
                                onclick="${isOutOfStock ? '' : `selectSizePro(this, '${v.Size}', ${stock})`}"
                                ${isOutOfStock ? 'disabled' : ''}>
                            ${v.Size}
                        </button>
                        <div class="stock-indicator ${stockClass}">
                            <i class="fa-solid ${stockIcon}"></i>
                            <span>${stockText}</span>
                        </div>
                    </div>
                `;
            });
            selectedSize = null;
        }

        function selectSizePro(btn, size, stock) {
            document.querySelectorAll('.size-option-pro').forEach(b => b.classList.remove('selected'));
            btn.classList.add('selected');
            selectedSize = size;
            currentVariantStock = stock;
        }





        function closeModal(id) {
            document.getElementById(id).style.display = 'none';
            document.body.style.overflow = 'auto'; // Restore scroll
        }

        // Quantity Controls (Uniqlo style)
        function increaseQty() {
            const input = document.getElementById('quantity-input');
            const currentVal = parseInt(input.value) || 1;
            const maxQty = currentVariantStock || 99; // Limit to stock or 99
            if (currentVal < maxQty) {
                input.value = currentVal + 1;
            }
        }

        function decreaseQty() {
            const input = document.getElementById('quantity-input');
            const currentVal = parseInt(input.value) || 1;
            if (currentVal > 1) {
                input.value = currentVal - 1;
            }
        }

        // Image Lightbox (Zoom on Click)
        function openImageLightbox(imageUrl) {
            // Accept parameter OR fallback to main image (for backward compatibility)
            const currentImage = imageUrl || (document.getElementById('pm-img')?.src);
            if (!currentImage) return;

            const lightbox = document.createElement('div');
            lightbox.className = 'image-lightbox';
            lightbox.innerHTML = `
                <button class="lightbox-close" onclick="this.parentElement.remove(); document.body.style.overflow='hidden';">
                    <i class="fa-solid fa-times"></i>
                </button>
                <img src="${currentImage}" alt="Zoomed product image">
            `;

            // Click anywhere to close
            lightbox.onclick = function (e) {
                if (e.target === lightbox || e.target.tagName === 'IMG') {
                    lightbox.remove();
                    document.body.style.overflow = 'hidden'; // Keep modal scroll locked
                }
            };

            document.body.appendChild(lightbox);
        }


        // Validate manual quantity input
        function validateQty(input) {
            let val = parseInt(input.value) || 1;
            const maxQty = currentVariantStock || 99;

            // Enforce limits
            if (val < 1) val = 1;
            if (val > maxQty) val = maxQty;

            // Update input
            input.value = val;
        }

        /* --- RELATED PRODUCTS LOGIC --- */
        /* --- RELATED PRODUCTS LOGIC --- */
        async function loadRelatedProducts(currentId) {
            const container = document.getElementById('pm-related-container');
            container.innerHTML = '<p style="text-align:center">Đang tải gợi ý...</p>';
            try {
                // Fetch random products or same category (simulated by random offset)
                const res = await fetch('/api/products?limit=4&page=1'); // Just grab recent
                const data = await res.json();
                container.innerHTML = '';
                const filtered = data.filter(p => p.ProductID != currentId).slice(0, 4);

                if (filtered.length === 0) {
                    container.innerHTML = '<p style="text-align:center">Không có sản phẩm nào.</p>';
                    return;
                }

                filtered.forEach(p => {
                    const price = p.Price.toLocaleString('vi-VN');
                    // Mock category if missing, or use CategoryName
                    const category = p.CategoryName || p.Category || 'Fashion';

                    container.innerHTML += `
                        <div class="card" onclick="openProductModal(${p.ProductID})">
                            <div class="image-wrapper">
                                <img src="${p.ImageURL}" alt="${escapeHtml(p.Name)}">
                            </div>
                            <div class="card-info">
                                <div class="category-label">${category}</div>
                                <h3>${escapeHtml(p.Name)}</h3>
                                <div class="price">${price}đ</div>
                            </div>
                        </div>
                    `;
                });
            } catch (e) {
                console.error(e);
                container.innerHTML = '';
            }
        }

        function selectSize(btn, s, stock) {
            document.querySelectorAll('.size-btn').forEach(b => b.classList.remove('selected'));
            btn.classList.add('selected');
            selectedSize = s;
            currentVariantStock = stock; // Lưu lại stock của size này
        }
        function selectStar(el) { selectedRating = parseInt(el.dataset.rating); document.querySelectorAll('#star-rating-selector i').forEach((s, i) => s.className = (i < selectedRating) ? 'fa-solid fa-star' : 'fa-regular fa-star'); }

        async function submitReview() {
            if (!currentUser) return showError("Đăng nhập đi bạn!");
            if (selectedRating === 0) return showError("Chấm sao đi!");
            try {
                await fetch('/api/reviews/submit', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ productId: currentViewingProduct.ProductID, userId: currentUser.UserID, rating: selectedRating, comment: document.getElementById('review-comment').value })
                });
                showSuccess("Đã gửi đánh giá!");
                closeModal('product-modal');
                setTimeout(() => location.reload(), 1500);
            } catch (e) {
                showError("Lỗi Server");
            }
        }

        function loadReviews(pid) {
            const list = document.getElementById('reviews-list');
            list.innerHTML = 'Đang tải...';
            fetch(`/api/reviews/${pid}`).then(r => r.json()).then(d => {
                list.innerHTML = d.length === 0 ? 'Chưa có đánh giá.' : '';
                d.forEach(r => list.innerHTML += `<div style="border-bottom:1px solid #eee; padding:5px 0"><b>${r.FullName}</b> (${r.Rating} sao)<br>${r.Comment}</div>`);
            });
        }

        // ============ CART MANAGEMENT ============
        function initCart() {
            window.cart = JSON.parse(localStorage.getItem('cart')) || [];
        }

        /* --- ACCORDION LOGIC --- */
        function toggleAcc(header) {
            const item = header.parentElement;
            const isActive = item.classList.contains('open');
            if (!isActive) item.classList.add('open');
            else item.classList.remove('open');
        }

        async function addToCartFromDetail() {
            if (!currentViewingProduct) {
                showError('Sản phẩm không tồn tại');
                return;
            }

            // ✅ VALIDATE INPUTS
            if (!selectedColorVariant) {
                showError('Vui lòng chọn màu sắc!');
                return;
            }
            if (!selectedSize) {
                showError('Vui lòng chọn size!');
                return;
            }

            // Lấy số lượng người dùng nhập
            const quantityInput = document.getElementById('quantity-input');
            const requestedQty = parseInt(quantityInput.value) || 1;
            const btn = document.querySelector('.btn-add-cart');
            
            // UI Loading
            const originalText = btn.innerText;
            btn.innerText = '⏳ Đang kiểm tra...';
            btn.disabled = true;

            try {
                 // 1. SERVER-SIDE STOCK CHECK
                const res = await fetch(`/api/products/${currentViewingProduct.ProductID}/full`);
                if (!res.ok) throw new Error('Lỗi kết nối Server');
                
                const data = await res.json();
                const variant = data.variants.find(v => v.Color === selectedColorVariant && v.Size === selectedSize);
                
                if (!variant) throw new Error('Sản phẩm/Size này không tồn tại');
                
                // Cập nhật lại biến global cho chắc
                currentVariantStock = variant.Stock;

                if (variant.Stock < requestedQty) {
                     throw new Error(`Rất tiếc, kho chỉ còn ${variant.Stock} sản phẩm!`);
                }

                // 2. ADD TO CART LOGIC
                // Lấy giỏ hàng hiện tại
                const cartStr = localStorage.getItem('cart');
                let cart = cartStr ? JSON.parse(cartStr) : [];

                // Key định danh: ProductID + Color + Size
                const exist = cart.find(item => 
                    item.ProductID === currentViewingProduct.ProductID && 
                    item.size === selectedSize && 
                    item.color === selectedColorVariant
                );

                if (exist) {
                     if (exist.quantity + requestedQty > variant.Stock) {
                        throw new Error(`Giỏ hàng đã có ${exist.quantity}, kho chỉ còn ${variant.Stock}!`);
                     }
                     exist.quantity += requestedQty;
                } else {
                    cart.push({
                        ProductID: currentViewingProduct.ProductID,
                        Name: currentViewingProduct.Name,
                        Price: currentViewingProduct.Price,
                        ImageURL: currentViewingProduct.ImageURL,
                        size: selectedSize,
                        color: selectedColorVariant, // Đã fix: thêm màu vào cart
                        quantity: requestedQty
                    });
                }

                localStorage.setItem('cart', JSON.stringify(cart));
                showSuccess(`✅ Đã thêm ${requestedQty} cái vào giỏ!`);
                updateCartBadge();
                closeModal('product-modal');

            } catch (e) {
                showError(e.message);
            } finally {
                btn.innerText = originalText;
                btn.disabled = false;
            }
        }

        // Global Network Check
        window.addEventListener('offline', () => showError('⚠️ Mất kết nối Internet!'));
        window.addEventListener('online', () => showSuccess('✅ Đã có mạng trở lại!'));

        // ============ VARIANT HELPERS ============
        function getColorCode(colorName) {
            const map = {
                'Đen': '#000000', 'Black': '#000000',
                'Trắng': '#ffffff', 'White': '#ffffff',
                'Xám': '#808080', 'Grey': '#808080',
                'Xanh': '#0000ff', 'Blue': '#0000ff',
                'Đỏ': '#ff0000', 'Red': '#ff0000',
                'Vàng': '#ffff00', 'Yellow': '#ffff00',
                'Hồng': '#ffc0cb', 'Pink': '#ffc0cb',
                'Be': '#f5f5dc', 'Beige': '#f5f5dc',
                'Nâu': '#a52a2a', 'Brown': '#a52a2a',
                'Cam': '#ffa500', 'Orange': '#ffa500',
                'Tím': '#800080', 'Purple': '#800080',
                'Xanh Lá': '#008000', 'Green': '#008000',
                'Xanh Dương': '#0000ff', 'Navy': '#000080'
            };
            return map[colorName] || '#cccccc'; // Default grey
        }

        function selectDetailColor(el, color, userClick = true) {
            // Update UI
            document.querySelectorAll('.color-swatch-pro').forEach(b => b.classList.remove('selected'));
            if (el) el.classList.add('selected');

            window.selectedColorVariant = color;
            window.selectedSize = null; // Reset size

            // Filter sizes available for this color
            const relevant = window.currentVariants.filter(v => v.Color === color);
            renderSizeOptions(relevant);

            // Optional: Update Main Image if variant has specific image? 
            // Currently using Gallery. Maybe jump to slide? (Not implemented)

            if (userClick) {
                // Toast or visual feedback? No need.
            }
        }

        function renderSizeOptions(variants) {
            const container = document.getElementById('size-container');
            container.innerHTML = '';

            if (!variants || variants.length === 0) {
                container.innerHTML = 'Hết hàng';
                return;
            }

            // Sort sizes: S, M, L, XL
            const sizeOrder = ['S', 'M', 'L', 'XL', 'XXL', '29', '30', '31', '32', 'Freestyle', 'FreeSize'];
            // Create map of unique sizes and their stock
            const uniqueSizes = {};
            variants.forEach(v => {
                // Sum stock if multiple entries? Usually 1 per color-size
                uniqueSizes[v.Size] = (uniqueSizes[v.Size] || 0) + v.Stock;
            });

            // Flatten to array and sort
            const sortedSizes = Object.keys(uniqueSizes).sort((a, b) => {
                return (sizeOrder.indexOf(a) - sizeOrder.indexOf(b));
            });

            sortedSizes.forEach(s => {
                const stock = uniqueSizes[s];
                const btn = document.createElement('div');
                btn.className = 'size-btn';
                btn.innerText = s;
                if (stock <= 0) {
                    btn.classList.add('disabled');
                    btn.title = 'Hết hàng';
                } else {
                    btn.onclick = function () { selectSize(this, s, stock); };
                }
                container.appendChild(btn);
            });
        }

        // ============ WISHLIST FUNCTIONS ============
        async function toggleWishlist() {
            if (!currentUser) {
                showError('Vui lòng đăng nhập để lưu yêu thích!');
                setTimeout(() => window.location.href = 'login.html', 1500);
                return;
            }

            if (!currentViewingProduct) return;

            const productId = currentViewingProduct.ProductID;
            const userId = currentUser.UserID;
            const btn = document.getElementById('btn-wishlist');

            try {
                // Kiểm tra đã yêu thích chưa
                const checkRes = await fetch(`/api/wishlist/check/${userId}/${productId}`);
                const checkData = await checkRes.json();

                if (checkData.isWishlisted) {
                    // Xóa khỏi wishlist
                    const res = await fetch(`/api/wishlist/${userId}/${productId}`, {
                        method: 'DELETE'
                    });
                    const data = await res.json();
                    if (data.success) {
                        showSuccess("✅ Đã xóa khỏi yêu thích!");
                        btn.style.background = 'white';
                        btn.style.color = '#ed1c24';
                        btn.innerHTML = '<i class="fa-regular fa-heart"></i>';
                    }
                } else {
                    // Thêm vào wishlist
                    const res = await fetch('/api/wishlist/add', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ userId: userId, productId: productId })
                    });
                    const data = await res.json();
                    if (data.success) {
                        showSuccess("✅ Đã thêm vào yêu thích!");
                        btn.style.background = '#ed1c24';
                        btn.style.color = 'white';
                        btn.innerHTML = '<i class="fa-solid fa-heart"></i>';
                    } else {
                        showError(data.message);
                    }
                }
            } catch (err) {
                showError('Lỗi: ' + err.message);
            }
        }

        // Cập nhật trạng thái wishlist khi mở modal
        async function updateWishlistButtonState() {
            if (!currentUser || !currentViewingProduct) return;

            const userId = currentUser.UserID;
            const productId = currentViewingProduct.ProductID;
            const btn = document.getElementById('btn-wishlist');

            if (!btn) return;

            try {
                const res = await fetch(`/api/wishlist/check/${userId}/${productId}`);
                const data = await res.json();

                if (data.isWishlisted) {
                    btn.style.background = '#ed1c24';
                    btn.style.color = 'white';
                    btn.innerHTML = '<i class="fa-solid fa-heart"></i>';
                } else {
                    btn.style.background = 'white';
                    btn.style.color = '#ed1c24';
                    btn.innerHTML = '<i class="fa-regular fa-heart"></i>';
                }
            } catch (err) {
                console.error('Lỗi check wishlist:', err);
            }
        }

        // ✅ HÀM CẬP NHẬT BADGE
        function updateCartBadge() {
            const cart = JSON.parse(localStorage.getItem('cart')) || [];
            const totalQty = cart.reduce((sum, item) => sum + item.quantity, 0);

            // Update main header badge
            const badges = document.querySelectorAll('.cart-badge, .cart-badge-small, #pm-cart-badge');

            badges.forEach(badge => {
                if (badge) {
                    badge.textContent = totalQty;
                    badge.style.display = totalQty > 0 ? 'flex' : 'none'; // Use flex to keep centering
                }
            });
        }
        // Init cart khi trang tải
        initCart();

        function openCart() { window.location.href = 'cart.html'; }
        function closeModal(id) { document.getElementById(id).style.display = 'none'; }
        function saveCartToLocalStorage() {
            localStorage.setItem('cart', JSON.stringify(cart));
        }
        function updateCartIcon() {
            try {
                const cart = JSON.parse(localStorage.getItem('cart')) || [];
                const totalQty = cart.reduce((sum, item) => sum + item.quantity, 0);

                const badge = document.querySelector('.cart-badge');
                if (badge) {
                    badge.innerText = totalQty;
                    badge.style.display = totalQty > 0 ? 'flex' : 'none';
                }
            } catch (e) {
                console.log('Lỗi update cart icon:', e);
            }
        }

        // Gọi khi trang tải
        document.addEventListener('DOMContentLoaded', updateCartIcon);

        function checkLoginUI() { if (currentUser) document.getElementById('user-area').innerHTML = `<a href="profile.html" style="color:black; font-weight:bold; margin-right:10px; text-decoration:none">Hi, ${currentUser.FullName}</a><a onclick="logout()" style="color:#555; cursor:pointer; font-size:12px">(Out)</a>`; }
        function logout() { if (confirm("Đăng xuất?")) { localStorage.removeItem('user'); location.reload(); } }

        function toggleSearch() { const o = document.getElementById('search-overlay'); o.style.display = o.style.display === 'flex' ? 'none' : 'flex'; if (o.style.display === 'flex') document.getElementById('search-input').focus(); }
        function searchProduct() {
            const searchInput = document.getElementById('header-search-input');
            const keyword = searchInput.value.trim();



            // ✅ LỌC TỪ DỮ LIỆU CLIENT (searchData hoặc allProducts)
            let source = searchData.length > 0 ? searchData : allProducts;
            let results = source.filter(p => {
                const name = (p.Name || '').toLowerCase();
                const desc = (p.Description || '').toLowerCase();
                const search = keyword.toLowerCase();
                return name.includes(search) || desc.includes(search);
            });



            // ✅ HIỂN THỊ KẾT QUẢ
            const container = document.getElementById('category-products');
            renderProducts(results, container, true);

            // ✅ CHUYỂN ĐẾN VIEW DANH MỤC
            document.getElementById('home-view').style.display = 'none';
            document.getElementById('category-view').style.display = 'block';
            document.getElementById('cat-header').textContent = `Kết quả tìm kiếm: "${keyword}"`;
            window.scrollTo(0, 0);
        }
        function showSuccess(m) {
            Toastify({
                text: "✅ " + m,
                duration: 1000,
                gravity: "top",
                position: "right",
                style: {
                    background: "#2ecc71",
                    borderRadius: "8px",
                    padding: "15px 20px",
                    fontWeight: "bold",
                    fontSize: "14px",
                    boxShadow: "0 4px 12px rgba(0,0,0,0.15)"
                }
            }).showToast();
        }
        function showError(m) {
            Toastify({
                text: "❌ " + m,
                duration: 3000,
                style: {
                    background: "#e74c3c",
                    borderRadius: "50px"
                }
            }).showToast();
        }

        window.addEventListener('scroll', () => {
            const h = document.getElementById('main-header');
            if (window.scrollY > 50 || document.getElementById('home-view').style.display === 'none') {
                h.classList.add('scrolled');
            } else {
                h.classList.remove('scrolled');
            }
        });

        // --- GIỎ HÀNG ---
        function renderCart() {
            const cartContainer = document.getElementById('cart-items');
            if (!cartContainer) return;

            if (cart.length === 0) {
                cartContainer.innerHTML = '<p style="text-align: center; padding: 20px;">Giỏ hàng trống</p>';
                document.getElementById('cart-total').textContent = '0 ₫';
                return;
            }

            let html = '<table style="width: 100%; border-collapse: collapse;">';
            html += '<tr style="background: #f0f0f0; border-bottom: 1px solid #ddd;">';
            html += '<th style="padding: 10px; text-align: left;">Sản phẩm</th>';
            html += '<th style="padding: 10px; text-align: center;">Size</th>';
            html += '<th style="padding: 10px; text-align: center;">Giá</th>';
            html += '<th style="padding: 10px; text-align: center;">SL</th>';
            html += '<th style="padding: 10px; text-align: center;">Thành tiền</th>';
            html += '<th style="padding: 10px; text-align: center;">Xóa</th>';
            html += '</tr>';

            let total = 0;
            cart.forEach((item, idx) => {
                const itemTotal = item.Price * item.quantity;
                total += itemTotal;
                html += `<tr style="border-bottom: 1px solid #ddd;">
                    <td style="padding: 10px;">${escapeHtml(item.Name)}</td>
                    <td style="padding: 10px; text-align: center; font-weight: bold; color: #ed1c24;">${item.size || 'N/A'}</td>
                    <td style="padding: 10px; text-align: center;">${item.Price.toLocaleString('vi-VN')} ₫</td>
                    <td style="padding: 10px; text-align: center;">
                        <input type="number" value="${item.quantity}" min="1" onchange="updateCartQty(${idx}, this.value)" style="width: 50px; padding: 5px;">
                    </td>
                    <td style="padding: 10px; text-align: center;">${itemTotal.toLocaleString('vi-VN')} ₫</td>
                    <td style="padding: 10px; text-align: center;"><button onclick="removeFromCart(${idx})" style="padding: 5px 10px; background: #ff4444; color: white; border: none; cursor: pointer;">Xóa</button></td>
                </tr>`;
            });

            html += '</table>';
            cartContainer.innerHTML = html;
            document.getElementById('cart-total').textContent = total.toLocaleString('vi-VN') + ' ₫';
        }