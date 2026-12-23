import { debugLog } from '../utils/debug'
// Image compression settings
const MAX_IMAGE_WIDTH = 1200  // Max width in pixels
const MAX_IMAGE_HEIGHT = 1200 // Max height in pixels
const IMAGE_QUALITY = 0.7     // JPEG quality (0.7 = 70%)
const MAX_IMAGE_SIZE_KB = 500 // Target max size in KB

/**
 * Compress and convert image to base64
 * - Resizes images larger than MAX dimensions
 * - Converts to JPEG for smaller size (preserves PNG transparency)
 * - Progressively reduces quality if still too large
 */
export const compressImage = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
        // If it's a small file or not an image, just convert directly.
        // GIF (animation) and SVG (vector, may have no intrinsic size) can't survive a canvas round-trip.
        if (file.size < 50 * 1024 || !file.type.startsWith('image/') ||
            file.type === 'image/gif' || file.type === 'image/svg+xml') {
            const reader = new FileReader()
            reader.onload = () => resolve(reader.result as string)
            reader.onerror = reject
            reader.readAsDataURL(file)
            return
        }

        const img = document.createElement('img')
        const reader = new FileReader()

        reader.onload = (e) => {
            img.src = e.target?.result as string
        }
        reader.onerror = reject
        reader.readAsDataURL(file)

        img.onload = () => {
            // Calculate new dimensions maintaining aspect ratio
            let width = img.width
            let height = img.height

            // Nothing to draw (image without intrinsic size) — keep the original bytes
            if (!width || !height) {
                resolve(img.src)
                return
            }

            if (width > MAX_IMAGE_WIDTH) {
                height = Math.round((height * MAX_IMAGE_WIDTH) / width)
                width = MAX_IMAGE_WIDTH
            }
            if (height > MAX_IMAGE_HEIGHT) {
                width = Math.round((width * MAX_IMAGE_HEIGHT) / height)
                height = MAX_IMAGE_HEIGHT
            }

            // Create canvas and draw resized image
            const canvas = document.createElement('canvas')
            canvas.width = width
            canvas.height = height
            const ctx = canvas.getContext('2d')

            if (!ctx) {
                reject(new Error('Could not get canvas context'))
                return
            }

            // Use high quality image smoothing
            ctx.imageSmoothingEnabled = true
            ctx.imageSmoothingQuality = 'high'
            ctx.drawImage(img, 0, 0, width, height)

            // Convert to JPEG with compression (unless PNG with transparency)
            let quality = IMAGE_QUALITY
            let dataUrl: string

            // Try JPEG first (smaller), fall back to PNG for transparency
            // (JPEG has no alpha channel: transparent PNG/WebP pixels would come out black)
            let keepPng = false
            if (file.type !== 'image/jpeg') {
                // Check if has transparency by looking at pixel data
                const imageData = ctx.getImageData(0, 0, width, height)
                let hasTransparency = false
                for (let i = 3; i < imageData.data.length; i += 4) {
                    if (imageData.data[i] < 255) {
                        hasTransparency = true
                        break
                    }
                }

                if (hasTransparency) {
                    keepPng = true
                    dataUrl = canvas.toDataURL('image/png')
                } else {
                    dataUrl = canvas.toDataURL('image/jpeg', quality)
                }
            } else {
                dataUrl = canvas.toDataURL('image/jpeg', quality)
            }

            // If still too large, reduce quality further
            // (not for transparent images — re-encoding them as JPEG would drop the alpha channel)
            while (!keepPng && dataUrl.length > MAX_IMAGE_SIZE_KB * 1024 * 1.37 && quality > 0.3) {
                quality -= 0.1
                dataUrl = canvas.toDataURL('image/jpeg', quality)
            }

            const originalSize = Math.round(file.size / 1024)
            const compressedSize = Math.round(dataUrl.length / 1024 / 1.37) // base64 is ~37% larger
            debugLog(`📷 Image compressed: ${originalSize}KB → ${compressedSize}KB (${Math.round((1 - compressedSize / originalSize) * 100)}% reduction)`)

            resolve(dataUrl)
        }

        img.onerror = () => reject(new Error('Failed to load image'))
    })
}
