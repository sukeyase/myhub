<template>
  <div
    class="grm-desktop-navigation__content"
    :class="{
      'grm-desktop-navigation__content--categories-collapsed': !homeMenuExpanded,
      'grm-desktop-navigation__content--narrow': narrow,
    }"
    :data-theme-pack="themeId"
  >
    <nav class="grm-desktop-navigation__primary-rail" aria-label="全局导航">
      <ul class="grm-desktop-navigation__primary-fixed">
        <li v-if="homeNavigationItem" class="grm-desktop-navigation__item-wrapper">
          <button
            type="button"
            class="grm-desktop-navigation__rail-item"
            :class="{ 'grm-desktop-navigation__rail-item--active': isGlobalItemActive(homeNavigationItem) }"
            :data-view-id="homeNavigationItem.id"
            :aria-current="isGlobalItemActive(homeNavigationItem) ? 'page' : undefined"
            :aria-label="homeNavigationItem.label"
            :title="homeNavigationItem.label"
            @click="$emit('navigate', homeNavigationItem.id)"
          >
            <span class="grm-desktop-navigation__icon">
              <AdaptiveThemeIcon :name="homeNavigationItem.icon" :theme-id="themeId" decorative size="20" />
            </span>
          </button>
        </li>
        <li class="grm-desktop-navigation__item-wrapper">
          <button
            ref="resourceToggleButton"
            type="button"
            class="grm-desktop-navigation__rail-item grm-desktop-navigation__resource-toggle"
            :class="{ 'grm-desktop-navigation__resource-toggle--expanded': homeMenuExpanded }"
            :aria-expanded="homeMenuExpanded"
            aria-controls="app-resource-category-panel"
            :aria-label="homeMenuExpanded ? '收起资源分类' : '展开资源分类'"
            :title="homeMenuExpanded ? '收起资源分类' : '展开资源分类'"
            @click="$emit('toggle-home-menu')"
          >
            <span class="grm-desktop-navigation__icon">
              <AdaptiveThemeIcon name="chevron-right" :theme-id="themeId" decorative size="18" />
            </span>
          </button>
        </li>
        <template v-if="!homeMenuExpanded">
          <li
            v-for="item in resourceImportItems"
            :key="'collapsed-import:' + item.id"
            class="grm-desktop-navigation__item-wrapper"
          >
            <button
              type="button"
              class="grm-desktop-navigation__rail-item"
              :aria-label="item.label"
              :title="item.label"
              data-nav-action="batch-import"
              @click="$emit('batch-import')"
            >
              <span class="grm-desktop-navigation__icon">
                <AdaptiveThemeIcon :name="item.icon" :theme-id="themeId" decorative size="18" />
              </span>
            </button>
          </li>
        </template>
      </ul>

      <div class="grm-desktop-navigation__primary-scroll" role="group" aria-label="管理与扩展入口">
        <template v-for="group in navGroups" :key="'global:' + group.key">
          <div
            v-if="hasGlobalItems(group)"
            class="grm-desktop-navigation__global-group"
            role="group"
            :aria-label="group.title || group.key"
            :data-nav-group="group.key"
          >
            <ul class="grm-desktop-navigation__global-items">
              <template v-for="item in group.items" :key="'global:' + group.key + ':' + item.id">
                <li
                  v-if="showGlobalItem(group, item) && item.id !== 'home'"
                  class="grm-desktop-navigation__item-wrapper"
                >
                  <button
                    type="button"
                    class="grm-desktop-navigation__rail-item"
                    :class="{ 'grm-desktop-navigation__rail-item--active': isGlobalItemActive(item) }"
                    :data-view-id="item.id"
                    :aria-current="isGlobalItemActive(item) ? 'page' : undefined"
                    :aria-label="item.label"
                    :title="item.label"
                    :data-nav-action="item.action === 'batch-import' ? 'batch-import' : undefined"
                    @click="item.action === 'batch-import' ? $emit('batch-import') : $emit('navigate', item.id)"
                  >
                    <span class="grm-desktop-navigation__icon">
                      <AdaptiveThemeIcon :name="item.icon" :theme-id="themeId" decorative size="20" />
                    </span>
                  </button>
                  <ul
                    v-if="item.children?.length"
                    class="grm-desktop-navigation__nested-items"
                    :aria-label="item.label + '子项'"
                  >
                    <li
                      v-for="child in item.children"
                      :key="child.id"
                      class="grm-desktop-navigation__item-wrapper"
                    >
                      <button
                        type="button"
                        class="grm-desktop-navigation__rail-item"
                        :class="{ 'grm-desktop-navigation__rail-item--active': child.isActive }"
                        :data-view-id="child.id"
                        :aria-current="child.isActive ? 'page' : undefined"
                        :aria-label="child.label"
                        :title="child.label"
                        @click="$emit('child-navigate', child)"
                      >
                        <span class="grm-desktop-navigation__icon">
                          <AdaptiveThemeIcon :name="child.icon" :theme-id="themeId" decorative size="18" />
                        </span>
                      </button>
                    </li>
                  </ul>
                </li>
              </template>
            </ul>
          </div>
        </template>

        <ul
          v-if="pluginNavigationItems.length"
          class="grm-desktop-navigation__global-items grm-desktop-navigation__plugin-items"
        >
          <li
            v-for="navItem in pluginNavigationItems"
            :key="navItem.id"
            class="grm-desktop-navigation__item-wrapper grm-desktop-navigation__plugin-item"
          >
            <button
              type="button"
              class="grm-desktop-navigation__rail-item"
              :aria-label="navItem.name"
              :title="navItem.name"
              :data-plugin-id="navItem.id"
              @click="$emit('plugin-navigate', navItem)"
            >
              <span class="grm-desktop-navigation__icon">
                <AdaptiveThemeIcon :name="navItem.icon" :theme-id="themeId" decorative size="20" />
              </span>
            </button>
          </li>
        </ul>
      </div>
    </nav>

    <aside
      v-if="homeMenuExpanded"
      id="app-resource-category-panel"
      class="grm-desktop-navigation__category-column"
      :data-theme-pack="themeId"
      aria-label="资源分类导航"
    >
      <header class="grm-desktop-navigation__category-header">
        <div class="grm-desktop-navigation__category-heading-row">
          <h2 class="grm-desktop-navigation__category-heading">{{ resourceSectionTitle }}</h2>
          <button
            type="button"
            class="grm-desktop-navigation__collapse-button"
            :aria-expanded="homeMenuExpanded"
            aria-controls="app-resource-category-panel"
            aria-label="收起资源分类"
            title="收起资源分类"
            @click="collapseCategoryColumn"
          >
            <AdaptiveThemeIcon name="chevron-left" :theme-id="themeId" decorative size="20" />
          </button>
        </div>
        <div v-if="resourceImportItems.length" class="grm-desktop-navigation__import-actions">
          <button
            v-for="item in resourceImportItems"
            :key="'panel-import:' + item.id"
            type="button"
            class="grm-desktop-navigation__import-action"
            :aria-label="item.label"
            :title="item.label"
            data-nav-action="batch-import"
            @click="$emit('batch-import')"
          >
            <span class="grm-desktop-navigation__icon grm-desktop-navigation__icon--import">
              <AdaptiveThemeIcon :name="item.icon" :theme-id="themeId" decorative size="16" />
            </span>
            <span class="grm-desktop-navigation__import-label">{{ item.label }}</span>
          </button>
        </div>
      </header>

      <ul class="grm-desktop-navigation__category-items" aria-label="资源分类">
        <li
          v-for="child in resourceChildren"
          :key="child.id"
          class="grm-desktop-navigation__category-item-wrapper"
        >
          <button
            type="button"
            class="grm-desktop-navigation__category-item"
            :class="{ 'grm-desktop-navigation__category-item--active': child.isActive }"
            :data-view-id="child.id"
            :aria-current="child.isActive ? 'page' : undefined"
            :aria-label="child.label"
            :title="child.label"
            @click="$emit('child-navigate', child)"
          >
            <span class="grm-desktop-navigation__category-icon">
              <AdaptiveThemeIcon :name="child.icon" :theme-id="themeId" decorative size="18" />
            </span>
            <span class="grm-desktop-navigation__category-label">{{ child.label }}</span>
          </button>
        </li>
      </ul>

      <ul v-if="categoryFooterItems.length" class="grm-desktop-navigation__category-footer" aria-label="资源管理">
        <li
          v-for="item in categoryFooterItems"
          :key="'category-footer:' + item.id"
          class="grm-desktop-navigation__category-item-wrapper"
        >
          <button
            type="button"
            class="grm-desktop-navigation__category-item"
            :class="{ 'grm-desktop-navigation__category-item--active': item.isActive }"
            :data-view-id="item.id"
            :aria-current="item.isActive ? 'page' : undefined"
            :aria-label="item.label"
            :title="item.label"
            @click="$emit('navigate', item.id)"
          >
            <span class="grm-desktop-navigation__category-icon">
              <AdaptiveThemeIcon :name="item.icon" :theme-id="themeId" decorative size="18" />
            </span>
            <span class="grm-desktop-navigation__category-label">{{ item.label }}</span>
          </button>
        </li>
      </ul>
    </aside>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import AdaptiveThemeIcon from '../theme-icons/SidebarThemeIcon.vue'
import type {
  SidebarNavChild,
  SidebarNavGroup,
  SidebarNavItem,
  SidebarPluginNavigationItem,
} from './types'

interface NavigationProjection {
  groups: readonly SidebarNavGroup[]
  resourceChildren: readonly SidebarNavChild[]
  resourceImportItems: readonly SidebarNavItem[]
  reorganized: boolean
}

const props = defineProps<{
  navGroups: readonly SidebarNavGroup[]
  pluginNavigationItems: readonly SidebarPluginNavigationItem[]
  homeMenuExpanded: boolean
  themeId: string
  narrow?: boolean
}>()

const emit = defineEmits<{
  navigate: [viewId: string]
  'child-navigate': [child: SidebarNavChild]
  'toggle-home-menu': []
  'plugin-navigate': [item: SidebarPluginNavigationItem]
  'batch-import': []
}>()

const resourceToggleButton = ref<HTMLButtonElement | null>(null)

const navigationProjection = computed(() => projectNavigation(props.navGroups))
const navGroups = computed(() => navigationProjection.value.groups)
const homeNavigationItem = computed(() => navGroups.value
  .flatMap((group) => group.items)
  .find((item) => item.id === 'home'))
const resourceChildren = computed<readonly SidebarNavChild[]>(() => {
  if (navigationProjection.value.reorganized) return navigationProjection.value.resourceChildren
  const resourceGroup = props.navGroups.find((group) => group.key === 'resources')
  return resourceGroup?.items.find((item) => item.id === 'home')?.children ?? []
})
const resourceImportItems = computed<readonly SidebarNavItem[]>(() => {
  if (navigationProjection.value.reorganized) return navigationProjection.value.resourceImportItems
  return props.navGroups
    .find((group) => group.key === 'resources')
    ?.items.filter((item) => item.action === 'batch-import') ?? []
})
const resourceSectionTitle = computed(() =>
  props.navGroups.find((group) => group.key === 'resources')?.title || '资源',
)
const categoryFooterItems = computed<readonly SidebarNavItem[]>(() => {
  const seen = new Set<string>()
  const items: SidebarNavItem[] = []

  for (const group of navGroups.value) {
    for (const item of group.items) {
      if (
        (item.id === 'resource-library' || item.id === 'category-center') &&
        !seen.has(item.id)
      ) {
        seen.add(item.id)
        items.push(item)
      }
    }
  }

  return items
})

function hasGlobalItems(group: SidebarNavGroup): boolean {
  return group.items.some((item) => item.id !== 'home' && showGlobalItem(group, item))
}

function showGlobalItem(group: SidebarNavGroup, item: SidebarNavItem): boolean {
  if (
    item.id === 'home' ||
    isProjectedResourceChild(group, item) ||
    (group.key === 'resources' && item.action === 'batch-import')
  ) {
    return false
  }

  if (
    props.homeMenuExpanded &&
    (item.id === 'resource-library' || item.id === 'category-center')
  ) {
    return false
  }

  return true
}

function isGlobalItemActive(item: SidebarNavItem): boolean {
  if (item.id !== 'home') return item.isActive
  return item.isActive && !resourceChildren.value.some((child) => child.isActive)
}

function collapseCategoryColumn(): void {
  emit('toggle-home-menu')
  void nextTick(() => resourceToggleButton.value?.focus())
}

function isProjectedResourceChild(group: SidebarNavGroup, item: SidebarNavItem): boolean {
  return navigationProjection.value.reorganized &&
    group.key === 'resources' &&
    navigationProjection.value.resourceChildren.includes(item)
}

function projectNavigation(sourceGroups: readonly SidebarNavGroup[]): NavigationProjection {
  const resourceIndexes = sourceGroups
    .map((group, index) => group.key === 'resources' ? index : -1)
    .filter((index) => index >= 0)
  if (resourceIndexes.length !== 1) return keepNavigation(sourceGroups)

  const resourceIndex = resourceIndexes[0]
  if (resourceIndex === undefined) return keepNavigation(sourceGroups)
  const resourceGroup = sourceGroups[resourceIndex]
  if (!resourceGroup) return keepNavigation(sourceGroups)

  const homeItems = resourceGroup.items.filter(
    (item) => item.id === 'home' && Array.isArray(item.children),
  )
  if (homeItems.length !== 1) return keepNavigation(sourceGroups)
  const homeItem = homeItems[0]
  if (!homeItem?.children) return keepNavigation(sourceGroups)

  const managementIndexes = sourceGroups
    .map((group, index) => group.key === 'management' ? index : -1)
    .filter((index) => index >= 0)
  if (managementIndexes.length > 1) return keepNavigation(sourceGroups)
  const managementIndex = managementIndexes[0]
  const canMoveResourceLibrary = managementIndex !== undefined
  const resourceImportItems = resourceGroup.items.filter((item) => item.action === 'batch-import')
  const resourceLibraryItems = resourceGroup.items.filter((item) => item.id === 'resource-library')
  const remainingResourceItems = resourceGroup.items.filter((item) => {
    if (item === homeItem || item.action === 'batch-import') return false
    return !(canMoveResourceLibrary && item.id === 'resource-library')
  })
  const projectedResourceItems: SidebarNavItem[] = [
    ...homeItem.children,
    ...remainingResourceItems,
  ]
  const groups: SidebarNavGroup[] = []

  sourceGroups.forEach((group, index) => {
    if (index === resourceIndex) {
      groups.push({
        key: 'home',
        title: '',
        items: [{ ...homeItem, children: undefined }],
      })
      groups.push({
        ...resourceGroup,
        items: projectedResourceItems,
      })
      return
    }
    if (index === managementIndex) {
      const hasResourceLibrary = group.items.some((item) => item.id === 'resource-library')
      const managementItems = [
        ...(!hasResourceLibrary && resourceLibraryItems[0] ? [resourceLibraryItems[0]] : []),
        ...group.items,
      ]
      groups.push({
        ...group,
        items: uniqueResourceLibraryItems(managementItems),
      })
      return
    }
    groups.push(group)
  })

  return {
    groups,
    resourceChildren: homeItem.children,
    resourceImportItems,
    reorganized: true,
  }
}

function keepNavigation(sourceGroups: readonly SidebarNavGroup[]): NavigationProjection {
  return {
    groups: sourceGroups,
    resourceChildren: [],
    resourceImportItems: [],
    reorganized: false,
  }
}

function uniqueResourceLibraryItems(items: readonly SidebarNavItem[]): SidebarNavItem[] {
  let hasResourceLibrary = false
  return items.filter((item) => {
    if (item.id !== 'resource-library') return true
    if (hasResourceLibrary) return false
    hasResourceLibrary = true
    return true
  })
}
</script>

<style scoped>
.grm-desktop-navigation__content {
  display: grid;
  grid-template-columns: 56px minmax(128px, 1fr);
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  container-name: grm-navigation-menu;
  container-type: size;
  color: var(--text-primary, #1f2937);
}

.grm-desktop-navigation__content--categories-collapsed {
  grid-template-columns: 56px;
}

.grm-desktop-navigation__primary-rail {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border-inline-end: 1px solid var(--border-color, #d7dee8);
  background: var(--bg-card, #ffffff);
}

.grm-desktop-navigation__primary-fixed,
.grm-desktop-navigation__primary-scroll,
.grm-desktop-navigation__global-items,
.grm-desktop-navigation__nested-items,
.grm-desktop-navigation__category-items,
.grm-desktop-navigation__category-footer {
  margin: 0;
  padding: 0;
  list-style: none;
}

.grm-desktop-navigation__primary-fixed {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  gap: 4px;
  padding: 6px 8px 2px;
}

.grm-desktop-navigation__primary-scroll {
  flex: 1 1 auto;
  min-height: 0;
  padding: 2px 8px 8px;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}

.grm-desktop-navigation__global-group {
  min-width: 0;
}

.grm-desktop-navigation__global-group + .grm-desktop-navigation__global-group,
.grm-desktop-navigation__plugin-item {
  margin-top: 6px;
}

.grm-desktop-navigation__item-wrapper,
.grm-desktop-navigation__category-item-wrapper {
  min-width: 0;
  margin: 2px 0;
}

.grm-desktop-navigation__rail-item {
  box-sizing: border-box;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  min-height: 40px;
  padding: 0;
  border: 1px solid transparent;
  border-inline-start: 3px solid transparent;
  border-radius: 10px;
  background: transparent;
  color: var(--text-primary, #1f2937);
  font: inherit;
  cursor: pointer;
  transition: background-color 0.14s ease, border-color 0.14s ease;
}

.grm-desktop-navigation__rail-item:hover {
  border-color: var(--border-color, #d7dee8);
  background: var(--bg-sidebar-hover);
}

.grm-desktop-navigation__rail-item--active {
  border-color: color-mix(in srgb, var(--color-primary, #0ea5e9) 30%, var(--border-color, #d7dee8));
  border-inline-start-color: var(--color-primary, #0ea5e9);
  background: color-mix(in srgb, var(--color-primary, #0ea5e9) 9%, var(--bg-card, #ffffff));
}

.grm-desktop-navigation__rail-item:focus-visible,
.grm-desktop-navigation__category-item:focus-visible,
.grm-desktop-navigation__collapse-button:focus-visible,
.grm-desktop-navigation__import-action:focus-visible {
  outline: 2px solid var(--color-primary, #0ea5e9);
  outline-offset: 2px;
}

.grm-desktop-navigation__icon {
  display: inline-grid;
  place-items: center;
  width: 24px;
  height: 24px;
}

.grm-desktop-navigation__resource-toggle .grm-desktop-navigation__icon {
  transition: transform 0.14s ease;
}

.grm-desktop-navigation__resource-toggle--expanded .grm-desktop-navigation__icon {
  transform: rotate(180deg);
}

.grm-desktop-navigation__nested-items {
  padding-inline-start: 4px;
}

.grm-desktop-navigation__category-column {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border-inline-start: 1px solid var(--border-color, #d7dee8);
  background: color-mix(in srgb, var(--bg-card, #ffffff) 96%, var(--bg-sidebar-hover));
}

.grm-desktop-navigation__category-header {
  flex: 0 0 auto;
  min-width: 0;
  padding: 8px 8px 6px;
  border-bottom: 1px solid var(--border-color, #d7dee8);
}

.grm-desktop-navigation__category-heading-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  min-width: 0;
  min-height: 32px;
}

.grm-desktop-navigation__category-heading {
  min-width: 0;
  margin: 0;
  overflow: hidden;
  color: var(--text-tertiary);
  font-size: var(--font-size-sm, 0.75rem);
  font-weight: var(--font-weight-semibold, 600);
  line-height: 1.35;
  letter-spacing: 0.04em;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.grm-desktop-navigation__collapse-button {
  display: grid;
  flex: 0 0 36px;
  place-items: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 1px solid var(--border-color, #d7dee8);
  border-radius: 8px;
  background: var(--bg-card, #ffffff);
  color: var(--text-primary, #1f2937);
  cursor: pointer;
}

.grm-desktop-navigation__collapse-button:hover {
  border-color: var(--border-color, #d7dee8);
  background: var(--bg-sidebar-hover);
}

.grm-desktop-navigation__import-actions {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  padding-top: 4px;
}

.grm-desktop-navigation__import-action {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  width: 100%;
  min-width: 0;
  min-height: 32px;
  gap: 8px;
  padding: 4px 8px;
  border: 1px solid var(--border-color, #d7dee8);
  border-radius: 8px;
  background: var(--bg-card, #ffffff);
  color: var(--text-primary, #1f2937);
  font: inherit;
  text-align: start;
  cursor: pointer;
}

.grm-desktop-navigation__import-action:hover {
  border-color: var(--color-primary, #0ea5e9);
  background: var(--bg-sidebar-hover);
}

.grm-desktop-navigation__icon--import {
  flex: 0 0 18px;
  width: 18px;
  height: 18px;
}

.grm-desktop-navigation__import-label,
.grm-desktop-navigation__category-label {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.grm-desktop-navigation__category-items {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  padding: 6px 6px 8px;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}

.grm-desktop-navigation__category-item {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  width: 100%;
  min-width: 0;
  min-height: 36px;
  gap: 8px;
  padding: 5px 7px;
  border: 1px solid transparent;
  border-inline-start: 3px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--text-primary, #1f2937);
  font: inherit;
  font-size: var(--font-size-base, 0.875rem);
  line-height: var(--line-height-base, 1.5);
  text-align: start;
  cursor: pointer;
  transition: background-color 0.14s ease, border-color 0.14s ease;
}

.grm-desktop-navigation__category-item:hover {
  border-color: var(--border-color, #d7dee8);
  background: var(--bg-sidebar-hover);
}

.grm-desktop-navigation__category-item--active {
  border-color: color-mix(in srgb, var(--color-primary, #0ea5e9) 30%, var(--border-color, #d7dee8));
  border-inline-start-color: var(--color-primary, #0ea5e9);
  background: color-mix(in srgb, var(--color-primary, #0ea5e9) 9%, var(--bg-card, #ffffff));
}

.grm-desktop-navigation__category-icon {
  display: inline-grid;
  flex: 0 0 20px;
  place-items: center;
  width: 20px;
  height: 20px;
}

.grm-desktop-navigation__category-footer {
  flex: 0 0 auto;
  min-width: 0;
  padding: 6px;
  border-top: 1px solid var(--border-color, #d7dee8);
}

.grm-desktop-navigation__content--narrow .grm-desktop-navigation__category-header {
  padding-inline: 6px;
}

.grm-desktop-navigation__content--narrow .grm-desktop-navigation__category-items {
  padding-inline: 4px;
}

.grm-desktop-navigation__content--narrow .grm-desktop-navigation__category-item {
  gap: 5px;
  padding-inline: 5px;
  font-size: var(--font-size-base, 0.875rem);
}

.grm-desktop-navigation__content--narrow .grm-desktop-navigation__category-icon {
  flex-basis: 18px;
  width: 18px;
  height: 18px;
}

.grm-desktop-navigation__content--narrow .grm-desktop-navigation__category-footer {
  padding-inline: 4px;
}

.grm-desktop-navigation__nested-items {
  margin: 0;
  padding-inline-start: 4px;
  list-style: none;
}

.grm-desktop-navigation__nested-items .grm-desktop-navigation__rail-item {
  width: 36px;
  height: 36px;
  min-height: 36px;
}

@container grm-navigation-menu (max-height: 320px) {
  .grm-desktop-navigation__category-column {
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
    scroll-padding-block: 4px;
  }

  .grm-desktop-navigation__category-items {
    flex: 0 0 auto;
    overflow: visible;
  }

  .grm-desktop-navigation__category-item,
  .grm-desktop-navigation__collapse-button,
  .grm-desktop-navigation__import-action {
    scroll-margin-block: 4px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .grm-desktop-navigation__rail-item,
  .grm-desktop-navigation__category-item,
  .grm-desktop-navigation__resource-toggle .grm-desktop-navigation__icon {
    transition: none;
  }
}
</style>
