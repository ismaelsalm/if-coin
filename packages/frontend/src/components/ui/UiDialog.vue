<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue';

interface Props {
  open: boolean;
  title: string;
  description?: string;
  contentClass?: string;
}

const props = withDefaults(defineProps<Props>(), {
  description: '',
  contentClass: 'max-w-lg',
});
const emit = defineEmits<{ close: [] }>();

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && props.open) {
    emit('close');
  }
}

onMounted(() => document.addEventListener('keydown', onKeydown));
onUnmounted(() => document.removeEventListener('keydown', onKeydown));
</script>

<template>
  <Teleport to="body">
    <div
      v-if="props.open"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      @click.self="emit('close')"
    >
      <div
        role="dialog"
        aria-modal="true"
        class="w-full rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container shadow-lg overflow-hidden"
        :class="props.contentClass"
      >
        <header
          class="flex items-start justify-between gap-gutter-md px-gutter-lg py-gutter-md border-b border-light-outline-variant dark:border-dark-outline-variant"
        >
          <div class="flex flex-col gap-0.5">
            <h2 class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              {{ props.title }}
            </h2>
            <p
              v-if="props.description"
              class="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
            >
              {{ props.description }}
            </p>
          </div>
          <button
            type="button"
            aria-label="Fechar"
            class="w-7 h-7 inline-flex items-center justify-center rounded text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high"
            @click="emit('close')"
          >
            ✕
          </button>
        </header>
        <div class="p-gutter-lg">
          <slot />
        </div>
      </div>
    </div>
  </Teleport>
</template>
