import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '../lib/cn';

/**
 * Heights follow the touch rule (D3): every size is 44px on phone and tablet. `sm` drops
 * to 36px from the `lg` breakpoint, for dense desktop surfaces such as table rows.
 * Export `buttonVariants` so links that act as buttons look identical.
 */
export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 rounded-control font-medium transition-colors duration-150 disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        primary: 'bg-brand text-paper hover:bg-brand-deep',
        secondary: 'border border-line-strong bg-paper text-ink hover:border-muted hover:bg-surface',
        ghost: 'text-ink hover:bg-gold-soft',
        danger: 'bg-danger text-paper hover:bg-danger/85',
      },
      size: {
        sm: 'h-11 px-3 text-sm lg:h-9',
        md: 'h-11 px-4 text-sm',
        lg: 'h-12 px-6 text-base',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = 'button', ...props }, ref) => (
    <button ref={ref} type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />
  ),
);
Button.displayName = 'Button';
