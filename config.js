// API Configuration
const API_CONFIG = {
    // Tự động detect môi trường
    BASE_URL: '', // Relative path - works for localhost, 127.0.0.1, and 192.168.x.x

    // Timeout settings
    TIMEOUT: 10000, // 10 seconds

    // Retry settings
    MAX_RETRIES: 3,
    RETRY_DELAY: 2000 // 2 seconds
};

// Helper function để gọi API với retry logic
async function fetchWithRetry(url, options = {}, retryCount = 0) {
    try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), API_CONFIG.TIMEOUT);

        const response = await fetch(url, {
            ...options,
            signal: controller.signal
        });

        clearTimeout(timeoutId);

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }

        return response;
    } catch (error) {
        // Nếu là lỗi network và còn retry
        if (retryCount < API_CONFIG.MAX_RETRIES &&
            (error.name === 'AbortError' || error.message.includes('Failed to fetch'))) {
            console.log(`⚠️ Retry ${retryCount + 1}/${API_CONFIG.MAX_RETRIES} cho ${url}`);
            await new Promise(resolve => setTimeout(resolve, API_CONFIG.RETRY_DELAY));
            return fetchWithRetry(url, options, retryCount + 1);
        }
        throw error;
    }
}

// Export để dùng trong các file khác
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { API_CONFIG, fetchWithRetry };
}
