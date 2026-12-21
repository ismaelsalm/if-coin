<script setup lang="ts">
import UiBadge from '@/components/ui/UiBadge.vue';

interface Props {
  title: string;
  milestone: string;
  description: string;
}

const props = defineProps<Props>();
</script>

<template>
  <div
    class="rounded-md border border-dashed border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container p-gutter-xl flex flex-col gap-gutter-md"
  >
    <div class="flex items-center gap-gutter-sm">
      <h1 class="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
        {{ props.title }}
      </h1>
      <UiBadge variant="status">{{ props.milestone }}</UiBadge>
    </div>
    <p
      class="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant max-w-2xl"
    >
      {{ props.description }}
    </p>
  </div>
</template>
