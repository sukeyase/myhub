<template>
  <section class="library-page-frame" :aria-label="ariaLabel || undefined">
    <div v-if="$slots.header || $slots.actions" class="library-page-frame__header">
      <div v-if="$slots.header" class="library-page-frame__heading">
        <slot name="header" />
      </div>
      <div v-if="$slots.actions" class="library-page-frame__actions">
        <slot name="actions" />
      </div>
    </div>

    <div v-if="$slots.search" class="library-page-frame__search">
      <slot name="search" />
    </div>

    <nav v-if="$slots.categories" class="library-page-frame__categories" :aria-label="categoriesLabel">
      <slot name="categories" />
    </nav>

    <div class="library-page-frame__body" :class="{ 'library-page-frame__body--with-detail': $slots.detail }">
      <main class="library-page-frame__main">
        <div v-if="$slots.sections" class="library-page-frame__sections">
          <slot name="sections" />
        </div>
        <slot />
      </main>

      <aside v-if="$slots.detail" class="library-page-frame__detail" :aria-label="detailLabel">
        <slot name="detail" />
      </aside>
    </div>
  </section>
</template>

<script setup lang="ts">
withDefaults(defineProps<{
  ariaLabel?: string
  categoriesLabel?: string
  detailLabel?: string
}>(), {
  ariaLabel: '',
  categoriesLabel: 'Categories',
  detailLabel: 'Resource details',
})
</script>

<style src="../../styles/components/library-shell.scss" lang="scss"></style>
