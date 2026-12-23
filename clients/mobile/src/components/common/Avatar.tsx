import { useState, useEffect } from 'react';
import { User } from 'lucide-react';

interface AvatarProps {
    src?: string;
    name?: string;
    size?: number;
    className?: string;
}

/**
 * Avatar component that handles image loading errors gracefully.
 * Shows initials or icon when image fails to load (e.g., 429 rate limit).
 */
export function Avatar({ src, name, size = 18, className = '' }: AvatarProps) {
    const [hasError, setHasError] = useState(false);
    const [isLoaded, setIsLoaded] = useState(false);

    // Reset states when src changes
    useEffect(() => {
        setHasError(false);
        setIsLoaded(false);
    }, [src]);

    // Get initials from name
    const getInitials = (name?: string): string => {
        if (!name) return '';
        const parts = name.trim().split(' ');
        if (parts.length >= 2) {
            return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
        }
        return parts[0].substring(0, 2).toUpperCase();
    };

    const initials = getInitials(name);

    // If no src or error, show fallback
    if (!src || hasError) {
        if (initials) {
            return (
                <div
                    className={`avatar-initials ${className}`}
                    style={{
                        width: size * 1.5,
                        height: size * 1.5,
                        fontSize: size * 0.6,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: '50%',
                        background: 'linear-gradient(135deg, var(--color-primary), var(--color-accent))',
                        color: 'white',
                        fontWeight: 600,
                    }}
                >
                    {initials}
                </div>
            );
        }
        return <User size={size} />;
    }

    return (
        <>
            {/* Show loading placeholder until image loads */}
            {!isLoaded && (
                <div
                    className={`avatar-loading ${className}`}
                    style={{
                        width: size * 1.5,
                        height: size * 1.5,
                        borderRadius: '50%',
                        background: 'var(--color-bg-tertiary)',
                    }}
                />
            )}
            <img
                src={src}
                alt={name || 'User'}
                className={`user-avatar-img ${className}`}
                style={{ display: isLoaded ? 'block' : 'none' }}
                loading="eager"
                fetchPriority="high"
                referrerPolicy="no-referrer"
                onLoad={() => setIsLoaded(true)}
                onError={() => {
                    setHasError(true);
                    setIsLoaded(true);
                }}
            />
        </>
    );
}
