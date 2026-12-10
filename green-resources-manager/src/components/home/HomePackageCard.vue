<template>
  <!--
    第23阶段 23A-08｜首页资源包摘要大卡（D 基准 §9.3 一级尺寸层级）

    契约：
    - 只消费 HomePackagePreview（由 useHomePackagePreview 从真实媒体组推导），不调用任何 Electron API。
    - 卡主体单击只发出 select（选择/展开语义）；“查看全部 N 项资源”发出 view-all；
      两者都不启动/不播放/不打开任何成员、不执行真实文件操作。
    - “混合包”标签只来自成员规范身份异构（packageData.isMixed），绝不写成 resourceType。
    - 本阶段不显示“部分可用”标签：列表级可用性/缺盘属后续「首页资源可用性与缺盘状态呈现」，本卡不做探测、不构造结论。
    - 主预览与代表成员封面失败必须回退到受信类型占位图标，不显示破图。
    - 长标题单行省略并带完整 title；Unicode 与中日文混排不破坏布局。
    - 本卡不使用 ResourcePackageCardShell：其契约是横向可折叠行，与本处一级大卡（竖版、主预览 +
      成员摘要 + 整行查看全部）不匹配，故独立实现，不改动该壳层。
    - 样式使用既有设计令牌与玻璃层规范，不新增主题专属资产。
  -->
  <article
    class="home-package-card"
    :class="{ 'home-package-card--selected': selected }"
    :data-package-key="packageData.key"
    data-testid="home-package-card"
  >
    <button
      type="button"
      class="home-package-card__body"
      :aria-label="bodyLabel"
      @click="handleSelect"
    >
      <header class="home-package-card__header">
        <div class="home-package-card__title-row">
          <h3 class="home-package-card__title" :title="displayTitle">{{ displayTitle }}</h3>
          <span
            v-if="packageData.isMixed"
            class="home-package-card__mixed"
            role="status"
          >{{ $t('home.packageMixed') }}</span>
        </div>
        <p class="home-package-card__meta">{{ memberCountLabel }}</p>
      </header>

      <div class="home-package-card__preview">
        <span class="home-package-card__main" aria-hidden="true">
          <MediaCardCover
            :default-cover="!mainCover() && !packageData.mainPreview?.resourcePath"
            :cover-key="packageData.mainPreview ? memberKey(packageData.mainPreview) : packageData.groupId"
            :override-target="{ targetKind: 'media_group', targetType: '', targetId: packageData.groupId }"
            :source="mainCover()"
            :alt="packageData.mainPreview?.name || displayTitle"
            :resource-path="packageData.mainPreview?.resourcePath || ''"
            :resource-type="packageData.mainPreview?.resourceType || ''"
            :storage-binding="packageData.mainPreview?.storageBinding || null"
            :manual-cover="Boolean(mainCover())"
            :auto-preview-enabled="!mainBroken && Boolean(packageData.mainPreview?.resourcePath)"
            :fallback-enabled="false"
            :cover-icon="packageData.mainPreview?.iconKey || mainIconKey"
            class="home-package-card__main-cover"
            @cover-error="markMainBroken"
          >
            <template #default="{ coverKey, coverImageAttributes, handleCoverError }">
              <img
                v-if="mainCover()"
                :key="coverKey"
                v-bind="coverImageAttributes"
                class="home-package-card__main-img"
                @error="event => { markMainBroken(); handleCoverError(event, coverKey) }"
              />
              <AppIcon v-else :name="mainBroken ? mainIconKey : (packageData.mainPreview?.iconKey || mainIconKey)" decorative size="64" class="home-package-card__main-fallback" />
            </template>
          </MediaCardCover>
        </span>

        <div v-if="packageData.representativeMembers.length" class="home-package-card__members" role="list">
          <span
            v-for="member in packageData.representativeMembers"
            :key="member.resourceType + '::' + member.resourceId"
            class="home-package-card__member"
            role="listitem"
          >
            <span class="home-package-card__member-thumb" aria-hidden="true">
              <MediaCardCover
                :default-cover="!memberCover(member) && !member.resourcePath"
                :cover-key="memberKey(member)"
                :resource-id="member.resourceId"
                :source="memberCover(member)"
                :alt="member.name"
                :resource-path="member.resourcePath || ''"
                :resource-type="member.resourceType"
                :storage-binding="member.storageBinding || null"
                :manual-cover="Boolean(memberCover(member))"
                :auto-preview-enabled="!isMemberBroken(member) && Boolean(member.resourcePath)"
                :fallback-enabled="false"
                :cover-icon="member.iconKey"
                class="home-package-card__member-cover"
                @cover-error="markMemberBroken(member)"
              >
                <template #default="{ coverKey, coverImageAttributes, handleCoverError }">
                  <img
                    v-if="memberCover(member) && !isMemberBroken(member)"
                    :key="coverKey"
                    v-bind="coverImageAttributes"
                    class="home-package-card__member-img"
                    @error="event => { markMemberBroken(member); handleCoverError(event, coverKey) }"
                  />
                  <AppIcon v-else :name="member.iconKey" decorative size="22" class="home-package-card__member-fallback" />
                </template>
              </MediaCardCover>
            </span>
            <span class="home-package-card__member-info">
              <span class="home-package-card__member-name" :title="member.name || memberTypeName(member)">
                {{ member.name || memberTypeName(member) }}
              </span>
              <span class="home-package-card__member-meta">{{ memberMeta(member) }}</span>
            </span>
          </span>
        </div>
      </div>
    </button>

    <button
      type="button"
      class="home-package-card__view-all"
      :aria-label="viewAllLabel"
      @click="handleViewAll"
    >
      <span class="home-package-card__view-all-text">{{ viewAllLabel }}</span>
      <AppIcon name="chevron-right" decorative size="16" class="home-package-card__view-all-chevron" />
    </button>
  </article>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from '../common/AppIcon.vue'
import MediaCardCover from '../media-card/MediaCardCover.vue'
import { localCoverUrl } from '../../utils/localCoverUrl'
import type { HomePackageMember, HomePackagePreview } from '../../composables/useHomePackagePreview'

const props = defineProps<{
  packageData: HomePackagePreview
  selected?: boolean
}>()

const emit = defineEmits<{
  select: [pkg: HomePackagePreview]
  'view-all': [pkg: HomePackagePreview]
}>()

const { t } = useI18n()

const displayTitle = computed(() => props.packageData.title.trim() || t('common.mediaGroups.unnamed'))

/** 主预览封面加载失败项：切回受信类型占位图标（不伪造图片）。 */
const mainBroken = ref(false)

/** 代表成员封面加载失败项（key = resourceType::resourceId）。 */
const brokenMembers = ref<Set<string>>(new Set())

function memberKey(member: HomePackageMember): string {
  return member.resourceType + '::' + member.resourceId
}

function isMemberBroken(member: HomePackageMember): boolean {
  return brokenMembers.value.has(memberKey(member))
}

function markMainBroken(): void {
  mainBroken.value = true
}

function markMemberBroken(member: HomePackageMember): void {
  brokenMembers.value = new Set(brokenMembers.value).add(memberKey(member))
}

function memberCover(member: HomePackageMember): string {
  if (isMemberBroken(member) || !member.cover || member.cover === member.resourcePath) return ''
  return localCoverUrl(member.cover)
}

/** 主预览图：封面失败或为空 → 用主成员类型图标占位（稳定占位，不显示破图）。 */
function mainCover(): string {
  if (mainBroken.value) return ''
  const main = props.packageData.mainPreview
  if (!main || !main.cover || main.cover === main.resourcePath) return ''
  return localCoverUrl(main.cover)
}

/** 主占位图标键：优先主预览成员类型；无主成员时用通用资源包占位。 */
const mainIconKey = computed(() => {
  const main = props.packageData.mainPreview
  return main?.iconKey || 'placeholder'
})

/** 成员类型显示名。 */
function memberTypeName(member: HomePackageMember): string {
  return member.typeLabelKey ? t(member.typeLabelKey) : member.resourceType
}

/** 成员元数据：类型 · 格式（格式为空时只显示类型，不伪造）。 */
function memberMeta(member: HomePackageMember): string {
  const label = memberTypeName(member)
  return member.format ? label + ' · ' + member.format : label
}

const memberCountLabel = computed<string>(() =>
  t('home.packageMemberCount', { n: props.packageData.memberCount }),
)

const viewAllLabel = computed<string>(() =>
  t('home.packageViewAll', { n: props.packageData.memberCount }),
)

const bodyLabel = computed<string>(() => {
  const title = displayTitle.value
  const count = memberCountLabel.value
  return props.packageData.isMixed
    ? title + '，' + count + '，' + t('home.packageMixed')
    : title + '，' + count
})

function handleSelect(): void {
  emit('select', props.packageData)
}

function handleViewAll(): void {
  emit('view-all', props.packageData)
}
</script>

<style scoped>
/* 资源包摘要大卡：一级尺寸层级，显著大于普通收藏卡（170×212）。 */
.home-package-card {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 300px;
  min-width: 0;
  border-radius: var(--radius-lg);
  border: 1px solid var(--border-color);
  background: var(--bg-card);
  box-shadow: var(--shadow-sm);
  overflow: hidden;
  transition:
    transform var(--duration-fast) var(--ease-out),
    border-color var(--duration-fast) var(--ease-out),
    box-shadow var(--duration-fast) var(--ease-out);
}

.home-package-card:hover {
  transform: translateY(-1px);
  border-color: var(--color-primary);
  box-shadow: var(--shadow-sm);
}

.home-package-card:focus-within {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.home-package-card--selected {
  border-color: var(--color-primary);
  box-shadow: var(--shadow-sm);
}

.home-package-card__body {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-width: 0;
  padding: var(--spacing-md);
  text-align: left;
  background: transparent;
  border: none;
  cursor: pointer;
  color: inherit;
  font: inherit;
}

.home-package-card__header {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
  min-width: 0;
}

.home-package-card__title-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--spacing-sm);
  min-width: 0;
}

.home-package-card__title {
  margin: 0;
  font-size: var(--font-size-card-title);
  font-weight: var(--font-weight-semibold);
  line-height: 1.38;
  color: var(--text-primary);
  overflow: hidden;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  min-width: 0;
  overflow-wrap: anywhere;
}

.home-package-card__mixed {
  flex: 0 0 auto;
  padding: 2px var(--spacing-sm);
  border-radius: 999px;
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-base);
  white-space: nowrap;
}

.home-package-card__meta {
  margin: 0;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-base);
  color: var(--text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.home-package-card__preview {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
  margin-top: var(--spacing-sm);
  min-width: 0;
}

.home-package-card__main {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 10;
  border-radius: var(--radius-md);
  background: var(--bg-secondary);
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
}

.home-package-card__main-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.home-package-card__main-cover { width: 100%; height: 100%; }
.home-package-card__main-cover :deep(.media-image) { width: 100%; height: 100%; }

.home-package-card__main-fallback {
  color: var(--text-tertiary);
}

.home-package-card__members {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
  min-width: 0;
}

.home-package-card__member {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  min-width: 0;
}

.home-package-card__member-thumb {
  flex: 0 0 auto;
  width: 44px;
  height: 44px;
  border-radius: var(--radius-sm);
  background: var(--bg-secondary);
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
}

.home-package-card__member-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.home-package-card__member-cover { width: 100%; height: 100%; }
.home-package-card__member-cover :deep(.media-image) { width: 100%; height: 100%; }

.home-package-card__member-fallback {
  color: var(--text-tertiary);
}

.home-package-card__member-info {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.home-package-card__member-name {
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-base);
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  overflow-wrap: anywhere;
}

.home-package-card__member-meta {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-base);
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  overflow-wrap: anywhere;
}

.home-package-card__view-all {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  width: 100%;
  min-height: 44px;
  padding: var(--spacing-sm) var(--spacing-md);
  border-top: 1px solid var(--border-color);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-base);
  cursor: pointer;
  text-align: left;
}

.home-package-card__view-all:hover {
  background: var(--color-primary-soft);
}

.home-package-card__view-all:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.home-package-card__view-all-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  overflow-wrap: anywhere;
}

.home-package-card__view-all-chevron {
  flex: 0 0 auto;
}
</style>
