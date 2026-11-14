import { cn } from '../lib/cn';

export interface BrandLogoProps {
  /** `full`: round mark + "Capella" script. `mark`: the round mark alone, for tight spots. */
  variant?: 'full' | 'mark';
  /** Accessible name; pass an empty string when a visible label already names the brand. */
  alt?: string;
  className?: string;
}

/**
 * The Capella logo, served by each app from `public/brand/` (generated from
 * `assets/brand/capella-logo.jpg` with a transparent background). Size it with a
 * height class; the width follows the artwork.
 */
export function BrandLogo({ variant = 'full', alt = 'كابيلا', className }: BrandLogoProps) {
  return variant === 'mark' ? (
    <img
      src="/brand/capella-mark.png"
      alt={alt}
      width={192}
      height={192}
      className={cn('size-9 shrink-0 rounded-full', className)}
    />
  ) : (
    <img
      src="/brand/capella-logo.png"
      alt={alt}
      width={640}
      height={260}
      className={cn('h-9 w-auto shrink-0', className)}
    />
  );
}
