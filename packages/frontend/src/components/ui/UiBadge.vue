<script setup lang="ts">
import { cn } from '@/lib/utils';

interface Props {
  variant?: 'success' | 'warning' | 'error' | 'status' | 'numeric';
}

const props = withDefaults(defineProps<Props>(), {
  variant: 'status',
});

const variantClasses: Record<NonNullable<Props['variant']>, string> = {
  success:
    'bg-light-primary-container dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container font-label text-label-sm',
  warning:
    'bg-light-warning-container dark:bg-dark-warning-container text-light-on-warning-container dark:text-dark-on-warning-container font-mono text-mono-sm tabular-nums',
  error:
    'bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container font-mono text-mono-sm tabular-nums',
  status:
    'border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-high dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface font-label text-label-sm',
  numeric:
    'border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant font-mono text-mono-sm tabular-nums',
};
</script>

<template>
  <span
    :class="
      cn(
        'inline-flex items-center gap-gutter-xs px-gutter-sm py-0.5 rounded-sm shrink-0',
        variantClasses[props.variant]
      )
    "
  >
    <slot />
  </span>
</template>
