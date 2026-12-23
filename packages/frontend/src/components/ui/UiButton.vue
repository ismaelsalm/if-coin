<script setup lang="ts">
import { cn } from '@/lib/utils';

interface Props {
  variant?: 'primary' | 'success' | 'secondary' | 'destructive' | 'ghost';
  size?: 'sm' | 'md' | 'icon';
  type?: 'button' | 'submit' | 'reset';
  disabled?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  variant: 'secondary',
  size: 'md',
  type: 'button',
  disabled: false,
});

const variantClasses: Record<NonNullable<Props['variant']>, string> = {
  primary:
    'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary hover:opacity-90 border border-transparent',
  success:
    'bg-light-primary-container dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container hover:bg-emerald-200 dark:hover:bg-emerald-950 border border-transparent',
  secondary:
    'border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high',
  destructive:
    'border border-light-error dark:border-dark-error bg-transparent text-light-error dark:text-dark-error hover:bg-light-error-container dark:hover:bg-dark-error-container',
  ghost:
    'border border-transparent bg-transparent text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high hover:text-light-on-surface dark:hover:text-dark-on-surface',
};

const sizeClasses: Record<NonNullable<Props['size']>, string> = {
  sm: 'px-gutter-md py-1.5 text-label-md',
  md: 'px-gutter-lg py-gutter-sm text-label-lg',
  icon: 'w-8 h-8 p-0',
};
</script>

<template>
  <button
    :type="props.type"
    :disabled="props.disabled"
    :class="
      cn(
        'inline-flex items-center justify-center gap-gutter-xs rounded font-label transition-colors duration-state-change ease-state-change disabled:opacity-50 disabled:pointer-events-none shrink-0',
        variantClasses[props.variant],
        sizeClasses[props.size]
      )
    "
  >
    <slot />
  </button>
</template>
