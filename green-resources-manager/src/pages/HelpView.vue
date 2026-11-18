<template>
  <div class="grm-help-view">
    <div class="grm-help-view__content">
      <BundledUserGuide />

      <section class="grm-help-view__guides" aria-labelledby="grm-help-guides-heading">
        <h2 id="grm-help-guides-heading" class="grm-help-view__guides-heading">
          <AppIcon name="help" size="24" decorative />
          <span>{{ copy.guidesHeading }}</span>
        </h2>

        <ul class="grm-help-view__guide-list">
          <li
            v-for="guide in copy.guides"
            :key="guide.id"
            class="grm-help-view__guide"
            :class="{ 'is-expanded': expandedGuides[guide.id] }"
          >
            <h3 class="grm-help-view__guide-heading">
              <button
                :id="triggerId(guide.id)"
                class="grm-help-view__guide-toggle"
                type="button"
                :aria-expanded="expandedGuides[guide.id]"
                :aria-controls="panelId(guide.id)"
                @click="toggleGuide(guide.id)"
              >
                <AppIcon :name="guide.icon" size="24" decorative />
                <span class="grm-help-view__guide-title">{{ guide.title }}</span>
                <AppIcon
                  :name="expandedGuides[guide.id] ? 'chevron-down' : 'chevron-right'"
                  size="20"
                  decorative
                />
              </button>
            </h3>

            <div
              v-show="expandedGuides[guide.id]"
              :id="panelId(guide.id)"
              class="grm-help-view__guide-panel"
              role="region"
              :aria-labelledby="triggerId(guide.id)"
            >
              <ol class="grm-help-view__steps">
                <li v-for="(step, index) in guide.steps" :key="index">{{ step }}</li>
              </ol>
              <div class="grm-help-view__actions">
                <button
                  v-for="action in guide.actions"
                  :key="`${guide.id}-${action.target}`"
                  class="grm-help-view__action"
                  type="button"
                  @click="emit('navigate', action.target)"
                >
                  {{ action.label }}
                </button>
              </div>
            </div>
          </li>
        </ul>
      </section>

      <section class="grm-help-view__safety" aria-labelledby="grm-help-safety-heading">
        <h3 id="grm-help-safety-heading" class="grm-help-view__safety-heading">
          {{ copy.heading }}
        </h3>
        <p class="grm-help-view__safety-description">{{ copy.description }}</p>
        <ul class="grm-help-view__principles">
          <li
            v-for="principle in copy.principles"
            :key="principle.id"
            class="grm-help-view__principle"
          >
            <h4 class="grm-help-view__principle-title">{{ principle.title }}</h4>
            <p class="grm-help-view__principle-body">{{ principle.body }}</p>
          </li>
        </ul>
      </section>

      <footer class="grm-help-view__footer">
        <p class="grm-help-view__source-version">
          {{ copy.sourceVersion }} <span>v{{ packageJson.version }}</span>
        </p>
        <p class="grm-help-view__licenses">
          <span>{{ copy.licenses.project }}</span>
          <span>{{ copy.licenses.thirdParty }}</span>
        </p>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import AppIcon from '../components/common/AppIcon.vue'
import BundledUserGuide from '../components/help/BundledUserGuide.vue'
import i18n from '../locales'
import packageJson from '../../package.json'

type GuideId =
  | 'addResource'
  | 'browseResources'
  | 'categoriesAndTags'
  | 'searchAndFavorites'
  | 'sidebarAndDisplay'
  | 'profileAndSettings'
type PrincipleId = 'recordSeparation' | 'storageBinding' | 'batchImport'
type GuideTarget =
  | 'home'
  | 'resource-library'
  | 'category-center'
  | 'search'
  | 'favorites'
  | 'settings'
  | 'users'
type GuideAction = { label: string; target: GuideTarget }
type GuideMessage = { title: string; steps: string[]; actions: GuideAction[] }
type PrincipleMessage = { title: string; body: string }
type HelpLocaleMessages = {
  title: string
  heading: string
  description: string
  principles: Record<PrincipleId, PrincipleMessage>
  guidesHeading: string
  guides: Record<GuideId, GuideMessage>
  sourceVersion: string
  licenses: { project: string; thirdParty: string }
}
type HelpGuide = GuideMessage & { id: GuideId; icon: string }
type HelpPrinciple = PrincipleMessage & { id: PrincipleId }
type HelpViewCopy = Omit<HelpLocaleMessages, 'guides' | 'principles'> & {
  guides: HelpGuide[]
  principles: HelpPrinciple[]
}

const GUIDE_IDS: readonly GuideId[] = [
  'addResource',
  'browseResources',
  'categoriesAndTags',
  'searchAndFavorites',
  'sidebarAndDisplay',
  'profileAndSettings',
]
const PRINCIPLE_IDS: readonly PrincipleId[] = ['recordSeparation', 'storageBinding', 'batchImport']
const GUIDE_ICONS: Record<GuideId, string> = {
  addResource: 'folder',
  browseResources: 'folder-open',
  categoriesAndTags: 'tag',
  searchAndFavorites: 'search',
  sidebarAndDisplay: 'settings',
  profileAndSettings: 'user',
}

const expandedGuides = ref<Record<GuideId, boolean>>({
  addResource: false,
  browseResources: false,
  categoriesAndTags: false,
  searchAndFavorites: false,
  sidebarAndDisplay: false,
  profileAndSettings: false,
})

const copy = computed<HelpViewCopy>(() => {
  const localeMessages = i18n.global.getLocaleMessage(i18n.global.locale.value) as unknown as {
    help?: HelpLocaleMessages
  }
  const fallbackMessages = i18n.global.getLocaleMessage('zh-CN') as unknown as {
    help: HelpLocaleMessages
  }
  const help = localeMessages.help ?? fallbackMessages.help

  return {
    title: help.title,
    heading: help.heading,
    description: help.description,
    guidesHeading: help.guidesHeading,
    sourceVersion: help.sourceVersion,
    licenses: help.licenses,
    principles: PRINCIPLE_IDS.map((id) => ({ id, ...help.principles[id] })),
    guides: GUIDE_IDS.map((id) => ({ id, icon: GUIDE_ICONS[id], ...help.guides[id] })),
  }
})

function panelId(id: GuideId): string {
  return `grm-help-guide-panel-${id}`
}

function triggerId(id: GuideId): string {
  return `grm-help-guide-toggle-${id}`
}

function toggleGuide(id: GuideId): void {
  expandedGuides.value = {
    ...expandedGuides.value,
    [id]: !expandedGuides.value[id],
  }
}

const emit = defineEmits<{ (event: 'navigate', target: GuideTarget): void }>()
</script>

<style scoped lang="scss">
.grm-help-view {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  box-sizing: border-box;
  overflow-y: auto;
  padding: 24px clamp(16px, 3vw, 32px);
  color: var(--text-primary, #172033);
  background: var(--bg-primary, #f7f9fc);
}

.grm-help-view__content {
  width: 100%;
  max-width: 760px;
  min-width: 0;
  margin: 0 auto;
}

.grm-help-view__guides-heading {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0 0 12px;
  color: var(--text-primary, #172033);
  font-size: var(--font-size-md, 1rem);
  font-weight: 600;
  line-height: 1.35;
}

.grm-help-view__guides-heading :deep(.app-icon) {
  flex: 0 0 auto;
  color: var(--accent-color, #2f7d6b);
}

.grm-help-view__guide-list {
  margin: 0;
  padding: 0;
  border-top: 1px solid var(--border-color, #dbe3ec);
  list-style: none;
}

.grm-help-view__guide {
  min-width: 0;
  border-bottom: 1px solid var(--border-color, #dbe3ec);
}

.grm-help-view__guide-heading {
  margin: 0;
  font: inherit;
}

.grm-help-view__guide-toggle {
  display: grid;
  grid-template-columns: 36px minmax(0, 1fr) 20px;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 64px;
  padding: 12px;
  border: 0;
  border-radius: 6px;
  color: var(--text-primary, #172033);
  background: transparent;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.grm-help-view__guide-toggle:hover {
  background: var(--bg-secondary, #ffffff);
}

.grm-help-view__guide-toggle:focus-visible,
.grm-help-view__action:focus-visible {
  outline: 2px solid var(--accent-color, #2f7d6b);
  outline-offset: 2px;
}

.grm-help-view__guide-toggle > :deep(.app-icon:first-child) {
  color: var(--accent-color, #2f7d6b);
}

.grm-help-view__guide-toggle > :deep(.app-icon:last-child) {
  color: var(--text-secondary, #667085);
}

.grm-help-view__guide-title {
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: var(--font-size-base, 0.875rem);
  font-weight: 600;
  line-height: var(--line-height-base, 1.5);
}

.grm-help-view__guide-panel {
  min-width: 0;
  margin: 0 12px 0 60px;
  padding: 0 0 16px;
  color: var(--text-secondary, #667085);
}

.grm-help-view__steps {
  display: grid;
  gap: 8px;
  margin: 0;
  padding-left: 20px;
  line-height: var(--line-height-base, 1.5);
}

.grm-help-view__steps li {
  padding-left: 2px;
  overflow-wrap: anywhere;
}

.grm-help-view__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}

.grm-help-view__action {
  min-height: 44px;
  padding: 8px 14px;
  border: 1px solid var(--border-color, #dbe3ec);
  border-radius: 6px;
  color: var(--accent-color, #2f7d6b);
  background: var(--bg-secondary, #ffffff);
  font: inherit;
  line-height: var(--line-height-base, 1.5);
  text-align: left;
  cursor: pointer;
}

.grm-help-view__action:hover {
  border-color: var(--accent-color, #2f7d6b);
}

.grm-help-view__safety {
  margin-top: 28px;
  padding-top: 20px;
  border-top: 1px solid var(--border-color, #dbe3ec);
}

.grm-help-view__safety-heading {
  margin: 0;
  color: var(--text-primary, #172033);
  font-size: var(--font-size-md, 1rem);
  font-weight: 600;
  line-height: 1.35;
}

.grm-help-view__safety-description {
  margin: 8px 0 14px;
  color: var(--text-secondary, #667085);
  line-height: var(--line-height-base, 1.5);
}

.grm-help-view__principles {
  display: grid;
  gap: 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.grm-help-view__principle {
  min-width: 0;
  padding-left: 12px;
  border-left: 2px solid var(--border-color, #dbe3ec);
}

.grm-help-view__principle-title {
  margin: 0 0 4px;
  color: var(--text-primary, #172033);
  font-size: var(--font-size-base, 0.875rem);
  font-weight: 600;
  line-height: var(--line-height-base, 1.5);
}

.grm-help-view__principle-body {
  margin: 0;
  color: var(--text-secondary, #667085);
  line-height: var(--line-height-base, 1.5);
  overflow-wrap: anywhere;
}

.grm-help-view__footer {
  margin-top: 24px;
  padding-top: 14px;
  border-top: 1px solid var(--border-color, #dbe3ec);
  color: var(--text-secondary, #667085);
  font-size: var(--font-size-sm, 0.75rem);
  line-height: var(--line-height-base, 1.5);
}

.grm-help-view__footer p {
  margin: 0;
  overflow-wrap: anywhere;
}

.grm-help-view__source-version {
  color: var(--text-primary, #172033);
  font-weight: 600;
}

.grm-help-view__licenses {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
}

.grm-help-view__footer .grm-help-view__licenses {
  margin-top: 4px;
}
</style>
