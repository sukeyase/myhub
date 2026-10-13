<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from './common/AppIcon.vue'
import { Game } from '../configs/resources/game.ts'
import type {
	GameLaunchConfig,
	GameLaunchConfigMode,
	GameLaunchConfigResult,
	GameLaunchWorkingDirectory,
} from '../types/gameLaunchConfig.ts'
import { INVALID_GAME_LAUNCH_CONFIG } from '../types/gameLaunchConfig.ts'
import type { GameLaunchToolKind } from '../types/gameLaunchTools.ts'
import { validateGameLaunchConfig } from '../utils/gameLaunchConfig.ts'
import { validateGameLaunchTools } from '../utils/gameLaunchTools.ts'

type SaveConfigResult = { ok: boolean; code?: string }
type SaveConfig = (game: Game, config: GameLaunchConfig | null) => Promise<SaveConfigResult>
type ArgumentDraft = { id: number; value: string }
type EditorDraft = {
	mode: GameLaunchConfigMode
	toolId: string | null
	extraArgs: ArgumentDraft[]
	workingDirectoryMode: 'resource' | 'custom'
	customDirectory: string
}
type SaveAttempt = {
	id: number
	game: Game
	generation: number
}
type Copy = {
	heading: string
	intro: string
	gameMissing: string
	entryPath: string
	pathUnavailable: string
	unconfigured: string
	configured: string
	invalidLoaded: string
	setup: string
	edit: string
	replaceInvalid: string
	replacePrompt: string
	replaceConfirm: string
	clear: string
	clearPrompt: string
	direct: string
	locale: string
	tool: string
	mode: string
	extraArguments: string
	argumentHint: string
	argumentPlaceholder: string
	addArgument: string
	moveUp: string
	moveDown: string
	removeArgument: string
	workingDirectory: string
	resourceDirectory: string
	customDirectory: string
	customPath: string
	pathRequired: string
	selectTool: string
	chooseTool: string
	noTools: string
	missingTool: string
	invalidTools: string
	noSaveCallback: string
	invalidDraft: string
	toolRequired: string
	saveFailed: string
}

const COPY: Record<'zh-CN' | 'zh-TW' | 'en' | 'ja', Copy> = {
	'zh-CN': {
		heading: '启动设置',
		intro: '保存配置不会启动游戏。',
		gameMissing: '请选择一个游戏后再编辑启动配置。',
		entryPath: '原始入口',
		pathUnavailable: '没有入口路径',
		unconfigured: '尚未单独设置启动方式。',
		configured: '当前保存的启动方式',
		invalidLoaded: '现有启动配置无效，尚未更改。请显式重设或清除。',
		setup: '设置启动方式',
		edit: '编辑配置',
		replaceInvalid: '重设无效配置',
		replacePrompt: '这会在本地开始一份新草稿。保存前不会更改当前配置。',
		replaceConfirm: '开始新配置',
		clear: '清除配置',
		clearPrompt: '确认将此游戏的启动配置清除吗？此操作会提交 null。',
		direct: '直接启动',
		locale: '转区启动',
		tool: '启动器',
		mode: '启动方式',
		extraArguments: '启动参数',
		argumentHint: '每一行都是一个独立参数；空格和引号会按原样保留。',
		argumentPlaceholder: '输入一个参数',
		addArgument: '添加参数',
		moveUp: '上移',
		moveDown: '下移',
		removeArgument: '移除参数',
		workingDirectory: '工作目录',
		resourceDirectory: '跟随资源目录',
		customDirectory: '自定义目录',
		customPath: '目录路径',
		pathRequired: '请输入有效的工作目录。',
		selectTool: '已配置的启动器',
		chooseTool: '请选择一个启动器。',
		noTools: '没有已配置的启动器。',
		missingTool: '原启动器已缺失，仍保留当前选择。',
		invalidTools: '共享启动器配置无效；当前选择已保留。',
		noSaveCallback: '当前页面还不能保存此项配置。',
		invalidDraft: '配置内容无效，请检查后再保存。',
		toolRequired: '请选择一个启动器。',
		saveFailed: '配置未能保存。草稿仍保留，可以重试。',
	},
	'zh-TW': {
		heading: '啟動設定',
		intro: '儲存設定不會啟動遊戲。',
		gameMissing: '請先選擇遊戲，再編輯啟動設定。',
		entryPath: '原始入口',
		pathUnavailable: '沒有入口路徑',
		unconfigured: '尚未另外設定啟動方式。',
		configured: '目前儲存的啟動方式',
		invalidLoaded: '現有啟動設定無效，尚未變更。請明確重設或清除。',
		setup: '設定啟動方式',
		edit: '編輯設定',
		replaceInvalid: '重設無效設定',
		replacePrompt: '這會在本地建立新草稿。儲存前不會變更目前設定。',
		replaceConfirm: '開始新設定',
		clear: '清除設定',
		clearPrompt: '確定清除此遊戲的啟動設定嗎？此操作會提交 null。',
		direct: '直接啟動',
		locale: '轉區啟動',
		tool: '啟動器',
		mode: '啟動方式',
		extraArguments: '啟動參數',
		argumentHint: '每一列都是一個獨立參數；空格和引號會原樣保留。',
		argumentPlaceholder: '輸入一個參數',
		addArgument: '新增參數',
		moveUp: '上移',
		moveDown: '下移',
		removeArgument: '移除參數',
		workingDirectory: '工作目錄',
		resourceDirectory: '使用資源目錄',
		customDirectory: '自訂目錄',
		customPath: '目錄路徑',
		pathRequired: '請輸入有效的工作目錄。',
		selectTool: '已設定的啟動器',
		chooseTool: '請選擇啟動器。',
		noTools: '沒有已設定的啟動器。',
		missingTool: '原啟動器已不存在，仍保留目前選擇。',
		invalidTools: '共用啟動器設定無效；目前選擇已保留。',
		noSaveCallback: '目前頁面尚不能儲存此項設定。',
		invalidDraft: '設定內容無效，請檢查後再儲存。',
		toolRequired: '請選擇啟動器。',
		saveFailed: '設定無法儲存。草稿仍保留，可以重試。',
	},
	en: {
		heading: 'Launch setup',
		intro: 'Saving a configuration never launches the game.',
		gameMissing: 'Select a game before editing its launch setup.',
		entryPath: 'Original entry',
		pathUnavailable: 'No entry path',
		unconfigured: 'No launch method has been set separately.',
		configured: 'Saved launch method',
		invalidLoaded: 'The saved launch configuration is invalid and was left unchanged. Reset or clear it explicitly.',
		setup: 'Set up launch',
		edit: 'Edit configuration',
		replaceInvalid: 'Reset invalid configuration',
		replacePrompt: 'This starts a new local draft. The saved configuration stays unchanged until you save.',
		replaceConfirm: 'Start new configuration',
		clear: 'Clear configuration',
		clearPrompt: 'Clear this game’s launch configuration? This submits null.',
		direct: 'Direct launch',
		locale: 'Locale launch',
		tool: 'Launcher',
		mode: 'Launch method',
		extraArguments: 'Arguments',
		argumentHint: 'Each row is one argument. Spaces and quotes are kept exactly as entered.',
		argumentPlaceholder: 'Enter one argument',
		addArgument: 'Add argument',
		moveUp: 'Move up',
		moveDown: 'Move down',
		removeArgument: 'Remove argument',
		workingDirectory: 'Working directory',
		resourceDirectory: 'Use resource directory',
		customDirectory: 'Custom directory',
		customPath: 'Directory path',
		pathRequired: 'Enter a valid working directory.',
		selectTool: 'Configured launcher',
		chooseTool: 'Choose a launcher.',
		noTools: 'No launchers are configured.',
		missingTool: 'The previously selected launcher is missing. Its selection is preserved.',
		invalidTools: 'The shared launcher configuration is invalid. The current selection is preserved.',
		noSaveCallback: 'This page cannot save this configuration yet.',
		invalidDraft: 'This configuration is invalid. Review it before saving.',
		toolRequired: 'Choose a launcher.',
		saveFailed: 'The configuration could not be saved. Your draft is still here; try again.',
	},
	ja: {
		heading: '起動設定',
		intro: '設定を保存してもゲームは起動しません。',
		gameMissing: 'ゲームを選択してから起動設定を編集してください。',
		entryPath: '元の起動先',
		pathUnavailable: '起動先がありません',
		unconfigured: '起動方法は個別に設定されていません。',
		configured: '保存済みの起動方法',
		invalidLoaded: '保存済みの起動設定が無効です。変更していません。明示的に再設定または削除してください。',
		setup: '起動方法を設定',
		edit: '設定を編集',
		replaceInvalid: '無効な設定を再設定',
		replacePrompt: '新しい下書きを作成します。保存するまでは現在の設定を変更しません。',
		replaceConfirm: '新しい設定を開始',
		clear: '設定を削除',
		clearPrompt: 'このゲームの起動設定を削除しますか？ null を送信します。',
		direct: '直接起動',
		locale: 'ロケール起動',
		tool: 'ランチャー',
		mode: '起動方法',
		extraArguments: '起動引数',
		argumentHint: '各行が1つの引数です。空白と引用符は入力どおりに保持します。',
		argumentPlaceholder: '引数を入力',
		addArgument: '引数を追加',
		moveUp: '上へ',
		moveDown: '下へ',
		removeArgument: '引数を削除',
		workingDirectory: '作業ディレクトリ',
		resourceDirectory: 'リソースの場所を使う',
		customDirectory: 'カスタムディレクトリ',
		customPath: 'ディレクトリのパス',
		pathRequired: '有効な作業ディレクトリを入力してください。',
		selectTool: '設定済みランチャー',
		chooseTool: 'ランチャーを選択してください。',
		noTools: '設定済みランチャーはありません。',
		missingTool: '以前選択したランチャーがありません。選択は保持されています。',
		invalidTools: '共有ランチャー設定が無効です。現在の選択は保持されています。',
		noSaveCallback: 'このページではまだ設定を保存できません。',
		invalidDraft: '設定が無効です。確認してから保存してください。',
		toolRequired: 'ランチャーを選択してください。',
		saveFailed: '設定を保存できませんでした。下書きは残っています。再試行できます。',
	},
}

const props = defineProps<{
	visible: boolean
	game: Game | null
	launchTools?: unknown
	saveConfig?: SaveConfig
}>()

const emit = defineEmits<{
	(event: 'close'): void
}>()

const { locale, t } = useI18n({ useScope: 'global' })
const draft = ref<EditorDraft | null>(null)
const loadedResult = shallowRef<GameLaunchConfigResult | null>(null)
const showReplaceConfirmation = ref(false)
const showClearConfirmation = ref(false)
const hasSaveError = ref(false)
const currentAttempt = shallowRef<SaveAttempt | null>(null)
const editGeneration = ref(0)
const nextArgumentId = ref(0)
const nextAttemptId = ref(0)

const copy = computed(() => {
	const current = locale.value
	if (current.startsWith('en')) return COPY.en
	if (current.startsWith('ja')) return COPY.ja
	if (current === 'zh-TW') return COPY['zh-TW']
	return COPY['zh-CN']
})

const toolValidation = computed(() => validateGameLaunchTools(props.launchTools))
const toolProfiles = computed(() => (
	toolValidation.value.ok ? toolValidation.value.value?.profiles ?? [] : []
))
const hasInvalidToolData = computed(() => !toolValidation.value.ok)
const loadedConfig = computed(() => (
	loadedResult.value?.ok ? loadedResult.value.value : null
))
const loadedStatus = computed(() => {
	if (!props.visible) return 'hidden'
	if (!props.game || !loadedResult.value) return 'unavailable'
	if (!loadedResult.value.ok) return 'invalid'
	return loadedResult.value.value ? 'configured' : 'unconfigured'
})
const hasStoredOverride = computed(() => (
	loadedStatus.value === 'configured' || loadedStatus.value === 'invalid'
))
const currentToolId = computed(() => {
	if (draft.value) return draft.value.mode === 'tool' ? draft.value.toolId ?? '' : ''
	return loadedConfig.value?.mode === 'tool' ? loadedConfig.value.toolId : ''
})
const currentToolIsMissing = computed(() => (
	Boolean(currentToolId.value) &&
	!toolProfiles.value.some((profile) => profile.id === currentToolId.value)
))
const resourcePath = computed(() => props.game?.resourcePath.value ?? '')
const gameName = computed(() => props.game?.name.value ?? '')

function isCurrentAttempt(attempt: SaveAttempt): boolean {
	return props.visible &&
		props.game === attempt.game &&
		editGeneration.value === attempt.generation
}

const isSaving = computed(() => (
	currentAttempt.value !== null && isCurrentAttempt(currentAttempt.value)
))

function modeLabel(mode: GameLaunchConfigMode): string {
	switch (mode) {
		case 'direct': return copy.value.direct
		case 'locale': return copy.value.locale
		case 'tool': return copy.value.tool
	}
}

function toolKindLabel(kind: GameLaunchToolKind): string {
	switch (kind) {
		case 'krkr': return 'KRKR'
		case 'ons': return 'ONS'
		case 'custom': return copy.value.tool
	}
}

const loadedSummary = computed(() => (
	loadedConfig.value ? modeLabel(loadedConfig.value.mode) : ''
))

function newDraft(config: GameLaunchConfig | null): EditorDraft {
	const workingDirectory: GameLaunchWorkingDirectory =
		config?.workingDirectory ?? { mode: 'resource' }
	return {
		mode: config?.mode ?? 'direct',
		toolId: config?.mode === 'tool' ? config.toolId : null,
		extraArgs: (config?.extraArgs ?? []).map((value) => ({
			id: nextArgumentId.value++,
			value,
		})),
		workingDirectoryMode: workingDirectory.mode,
		customDirectory: workingDirectory.mode === 'custom' ? workingDirectory.path : '',
	}
}

function resetForOwner(game: Game | null, visible: boolean): void {
	editGeneration.value += 1
	draft.value = null
	currentAttempt.value = null
	showReplaceConfirmation.value = false
	showClearConfirmation.value = false
	hasSaveError.value = false
	if (!visible || !game) {
		loadedResult.value = null
		return
	}
	try {
		loadedResult.value = game.getLaunchConfigResult()
	} catch {
		loadedResult.value = {
			ok: false,
			code: INVALID_GAME_LAUNCH_CONFIG,
		}
	}
}

watch(
	() => [props.game, props.visible] as const,
	([game, visible]) => resetForOwner(game, visible),
	{ immediate: true, flush: 'sync' },
)

onUnmounted(() => {
	editGeneration.value += 1
	draft.value = null
	loadedResult.value = null
	currentAttempt.value = null
	showReplaceConfirmation.value = false
	showClearConfirmation.value = false
	hasSaveError.value = false
})

function startEditing(): void {
	if (!props.visible || !props.game || loadedStatus.value === 'invalid') return
	editGeneration.value += 1
	hasSaveError.value = false
	showReplaceConfirmation.value = false
	showClearConfirmation.value = false
	draft.value = newDraft(loadedConfig.value)
}

function confirmReplaceInvalid(): void {
	if (loadedStatus.value !== 'invalid' || !showReplaceConfirmation.value) return
	editGeneration.value += 1
	hasSaveError.value = false
	showReplaceConfirmation.value = false
	showClearConfirmation.value = false
	draft.value = newDraft(null)
}

function openReplaceConfirmation(): void {
	showClearConfirmation.value = false
	showReplaceConfirmation.value = true
}

function openClearConfirmation(): void {
	showReplaceConfirmation.value = false
	showClearConfirmation.value = true
}

function discardDraft(): void {
	editGeneration.value += 1
	draft.value = null
	currentAttempt.value = null
	showReplaceConfirmation.value = false
	showClearConfirmation.value = false
	hasSaveError.value = false
}

function requestClose(): void {
	if (isSaving.value) return
	discardDraft()
	emit('close')
}

function handleEscape(): void {
	if (isSaving.value) return
	if (showReplaceConfirmation.value) {
		showReplaceConfirmation.value = false
		return
	}
	if (showClearConfirmation.value) {
		showClearConfirmation.value = false
		return
	}
	requestClose()
}

function onModeChange(event: Event): void {
	const value = (event.target as HTMLSelectElement | null)?.value
	if (!draft.value || (value !== 'direct' && value !== 'locale' && value !== 'tool')) return
	draft.value.mode = value
	if (value === 'tool' && draft.value.toolId === null) draft.value.toolId = ''
	hasSaveError.value = false
}

function onWorkingDirectoryChange(event: Event): void {
	const value = (event.target as HTMLSelectElement | null)?.value
	if (!draft.value || (value !== 'resource' && value !== 'custom')) return
	draft.value.workingDirectoryMode = value
	hasSaveError.value = false
}

function onToolChange(event: Event): void {
	if (!draft.value) return
	draft.value.toolId = (event.target as HTMLSelectElement | null)?.value ?? ''
	hasSaveError.value = false
}

function onArgumentInput(index: number, event: Event): void {
	const argument = draft.value?.extraArgs[index]
	if (!argument) return
	argument.value = (event.target as HTMLInputElement | HTMLTextAreaElement | null)?.value ?? ''
	hasSaveError.value = false
}

function onCustomDirectoryInput(event: Event): void {
	if (!draft.value) return
	draft.value.customDirectory = (event.target as HTMLTextAreaElement | null)?.value ?? ''
	hasSaveError.value = false
}

function addArgument(): void {
	if (!draft.value || isSaving.value) return
	draft.value.extraArgs.push({ id: nextArgumentId.value++, value: '' })
	hasSaveError.value = false
}

function moveArgument(index: number, direction: -1 | 1): void {
	if (!draft.value || isSaving.value) return
	const destination = index + direction
	if (destination < 0 || destination >= draft.value.extraArgs.length) return
	const [argument] = draft.value.extraArgs.splice(index, 1)
	if (!argument) return
	draft.value.extraArgs.splice(destination, 0, argument)
	hasSaveError.value = false
}

function removeArgument(index: number): void {
	if (!draft.value || isSaving.value) return
	draft.value.extraArgs.splice(index, 1)
	hasSaveError.value = false
}

function makeConfigInput(value: EditorDraft): unknown {
	const workingDirectory: GameLaunchWorkingDirectory =
		value.workingDirectoryMode === 'resource'
			? { mode: 'resource' }
			: { mode: 'custom', path: value.customDirectory }
	const common = {
		version: 1,
		extraArgs: value.extraArgs.map((argument) => argument.value),
		workingDirectory,
	}
	if (value.mode === 'tool') {
		return { ...common, mode: 'tool', toolId: value.toolId ?? '' }
	}
	return { ...common, mode: value.mode }
}

const draftValidation = computed(() => (
	draft.value ? validateGameLaunchConfig(makeConfigInput(draft.value)) : null
))

const draftError = computed(() => {
	if (!draft.value || draftValidation.value?.ok) return ''
	if (draft.value.mode === 'tool' && !(draft.value.toolId ?? '').trim()) {
		return copy.value.toolRequired
	}
	if (
		draft.value.workingDirectoryMode === 'custom' &&
		!draft.value.customDirectory.trim()
	) {
		return copy.value.pathRequired
	}
	return copy.value.invalidDraft
})

const canSaveDraft = computed(() => (
	Boolean(
		draft.value &&
		props.game &&
		props.saveConfig &&
		!isSaving.value &&
		draftValidation.value?.ok &&
		draftValidation.value.value !== null,
	)
))

function saveIsCurrent(attempt: SaveAttempt): boolean {
	return isCurrentAttempt(attempt)
}

async function persistConfig(config: GameLaunchConfig | null): Promise<void> {
	const game = props.game
	const saveConfig = props.saveConfig
	if (!props.visible || !game || !saveConfig || isSaving.value) return

	const attempt: SaveAttempt = {
		id: ++nextAttemptId.value,
		game,
		generation: editGeneration.value,
	}
	currentAttempt.value = attempt
	hasSaveError.value = false

	try {
		const outcome = await saveConfig(game, config)
		if (!saveIsCurrent(attempt)) return
		if (!outcome || outcome.ok !== true) {
			hasSaveError.value = true
			return
		}
		discardDraft()
		emit('close')
	} catch {
		if (saveIsCurrent(attempt)) hasSaveError.value = true
	} finally {
		if (currentAttempt.value?.id === attempt.id) currentAttempt.value = null
	}
}

async function saveDraft(): Promise<void> {
	if (!draft.value || !canSaveDraft.value) return
	const validation = validateGameLaunchConfig(makeConfigInput(draft.value))
	if (!validation.ok || validation.value === null) return
	await persistConfig(validation.value)
}

async function confirmClearConfig(): Promise<void> {
	if (!showClearConfirmation.value || !hasStoredOverride.value || isSaving.value) return
	await persistConfig(null)
}

const showNoGame = computed(() => loadedStatus.value === 'unavailable' && props.visible)
</script>

<template>
	<section
		v-if="visible"
		class="game-launch-config-editor"
		data-testid="game-launch-config-editor"
		:aria-labelledby="'game-launch-config-title'"
		tabindex="-1"
		@keydown.esc.stop.prevent="handleEscape"
	>
		<header class="game-launch-config-editor__header">
			<div class="game-launch-config-editor__heading">
				<p v-if="gameName" class="game-launch-config-editor__game-name">{{ gameName }}</p>
				<h2 id="game-launch-config-title">{{ copy.heading }}</h2>
				<p class="game-launch-config-editor__intro">{{ copy.intro }}</p>
			</div>
			<button
				type="button"
				class="game-launch-config-editor__icon-button"
				data-action="close"
				:aria-label="t('common.close')"
				:disabled="isSaving"
				@click="requestClose"
			>
				×
			</button>
		</header>

		<div v-if="game" class="game-launch-config-editor__entry">
			<span class="game-launch-config-editor__label">{{ copy.entryPath }}</span>
			<code data-field="resource-path">{{ resourcePath || copy.pathUnavailable }}</code>
		</div>
		<p v-if="showNoGame" class="game-launch-config-editor__notice" data-state="no-game">
			{{ copy.gameMissing }}
		</p>

		<p
			v-if="hasInvalidToolData"
			class="game-launch-config-editor__notice"
			data-state="invalid-tools"
			role="status"
		>
			{{ copy.invalidTools }}
		</p>

		<div v-if="!draft && loadedStatus === 'unconfigured'" class="game-launch-config-editor__status">
			<p data-state="unconfigured">{{ copy.unconfigured }}</p>
			<button
				type="button"
				class="game-launch-config-editor__secondary-button"
				data-action="start-edit"
				@click="startEditing"
			>
				{{ copy.setup }}
			</button>
		</div>

		<div v-else-if="!draft && loadedStatus === 'configured'" class="game-launch-config-editor__status">
			<p class="game-launch-config-editor__label">{{ copy.configured }}</p>
			<p data-state="configured" class="game-launch-config-editor__summary">{{ loadedSummary }}</p>
			<p v-if="loadedConfig?.mode === 'tool' && currentToolIsMissing" class="game-launch-config-editor__hint" data-state="missing-tool-hint">
				{{ copy.missingTool }}
			</p>
			<div class="game-launch-config-editor__actions">
				<button
					type="button"
					class="game-launch-config-editor__secondary-button"
					data-action="start-edit"
					@click="startEditing"
				>
					{{ copy.edit }}
				</button>
				<button
					type="button"
					class="game-launch-config-editor__text-button"
					data-action="clear-config"
					:disabled="!saveConfig || isSaving"
					@click="openClearConfirmation"
				>
					{{ copy.clear }}
				</button>
			</div>
		</div>

		<div v-else-if="!draft && loadedStatus === 'invalid'" class="game-launch-config-editor__status">
			<p class="game-launch-config-editor__notice" data-state="invalid-loaded" role="alert">
				{{ copy.invalidLoaded }}
			</p>
			<div class="game-launch-config-editor__actions">
				<button
					type="button"
					class="game-launch-config-editor__secondary-button"
					data-action="replace-invalid"
					@click="openReplaceConfirmation"
				>
					{{ copy.replaceInvalid }}
				</button>
				<button
					type="button"
					class="game-launch-config-editor__text-button"
					data-action="clear-config"
					:disabled="!saveConfig || isSaving"
					@click="openClearConfirmation"
				>
					{{ copy.clear }}
				</button>
			</div>
		</div>

		<div
			v-if="showReplaceConfirmation"
			class="game-launch-config-editor__confirmation"
			data-state="replace-confirmation"
		>
			<p>{{ copy.replacePrompt }}</p>
			<div class="game-launch-config-editor__actions">
				<button
					type="button"
					class="game-launch-config-editor__secondary-button"
					data-action="confirm-replace"
					@click="confirmReplaceInvalid"
				>
					{{ copy.replaceConfirm }}
				</button>
				<button
					type="button"
					class="game-launch-config-editor__text-button"
					data-action="cancel-replace"
					@click="showReplaceConfirmation = false"
				>
					{{ t('common.cancel') }}
				</button>
			</div>
		</div>

		<div
			v-if="showClearConfirmation"
			class="game-launch-config-editor__confirmation"
			data-state="clear-confirmation"
			role="group"
			:aria-label="copy.clear"
		>
			<p>{{ copy.clearPrompt }}</p>
			<div class="game-launch-config-editor__actions">
				<button
					type="button"
					class="game-launch-config-editor__secondary-button"
					data-action="confirm-clear"
					:disabled="!saveConfig || isSaving"
					@click="confirmClearConfig"
				>
					{{ t('common.confirm') }}
				</button>
				<button
					type="button"
					class="game-launch-config-editor__text-button"
					data-action="cancel-clear"
					:disabled="isSaving"
					@click="showClearConfirmation = false"
				>
					{{ t('common.cancel') }}
				</button>
			</div>
		</div>

		<p
			v-if="!saveConfig"
			class="game-launch-config-editor__notice"
			data-state="save-unavailable"
			role="status"
		>
			{{ copy.noSaveCallback }}
		</p>
		<p v-if="hasSaveError" class="game-launch-config-editor__notice game-launch-config-editor__notice--error" data-state="save-error" role="alert">
			{{ copy.saveFailed }}
		</p>

		<form
			v-if="draft"
			class="game-launch-config-editor__form"
			data-state="editing"
			@submit.prevent="saveDraft"
		>
			<label class="game-launch-config-editor__field">
				<span class="game-launch-config-editor__label">{{ copy.mode }}</span>
				<select
					data-action="launch-mode"
					:value="draft.mode"
					:disabled="isSaving"
					@change="onModeChange"
				>
					<option value="direct">{{ copy.direct }}</option>
					<option value="locale">{{ copy.locale }}</option>
					<option value="tool">{{ copy.tool }}</option>
				</select>
			</label>

			<label v-if="draft.mode === 'tool'" class="game-launch-config-editor__field">
				<span class="game-launch-config-editor__label">{{ copy.selectTool }}</span>
				<select
					data-action="tool-id"
					:value="draft.toolId ?? ''"
					:disabled="isSaving || hasInvalidToolData"
					@change="onToolChange"
				>
					<option value="">{{ copy.chooseTool }}</option>
					<option
						v-if="draft.toolId && currentToolIsMissing"
						:value="draft.toolId"
						data-state="missing-tool"
					>
						{{ copy.missingTool }}
					</option>
					<option v-for="profile in toolProfiles" :key="profile.id" :value="profile.id">
						{{ profile.label }} ({{ toolKindLabel(profile.kind) }})
					</option>
				</select>
				<span v-if="currentToolIsMissing" class="game-launch-config-editor__hint" data-state="missing-tool-hint">
					{{ copy.missingTool }}
				</span>
				<span v-else-if="toolProfiles.length === 0 && !hasInvalidToolData" class="game-launch-config-editor__hint">
					{{ copy.noTools }}
				</span>
			</label>

			<section class="game-launch-config-editor__field" aria-labelledby="game-launch-args-label">
				<div class="game-launch-config-editor__field-heading">
					<div>
						<h3 id="game-launch-args-label" class="game-launch-config-editor__label">
							{{ copy.extraArguments }}
						</h3>
						<p class="game-launch-config-editor__hint">{{ copy.argumentHint }}</p>
					</div>
					<button
						type="button"
						class="game-launch-config-editor__icon-button"
						data-action="argument-add"
						:aria-label="copy.addArgument"
						:title="copy.addArgument"
						:disabled="isSaving"
						@click="addArgument"
					>
						+
					</button>
				</div>

				<p v-if="draft.extraArgs.length === 0" class="game-launch-config-editor__hint">
					{{ copy.argumentPlaceholder }}
				</p>
				<ol v-else class="game-launch-config-editor__argument-list">
					<li v-for="(argument, index) in draft.extraArgs" :key="argument.id">
						<textarea
							:value="argument.value"
							rows="1"
							wrap="soft"
							spellcheck="false"
							:data-index="index"
							data-action="argument-input"
							:aria-label="copy.extraArguments + ' ' + (index + 1)"
							:placeholder="copy.argumentPlaceholder"
							:disabled="isSaving"
							@input="onArgumentInput(index, $event)"
						/>
						<div class="game-launch-config-editor__argument-actions">
							<button
								type="button"
								class="game-launch-config-editor__icon-button"
								data-action="argument-move-up"
								:data-index="index"
								:aria-label="copy.moveUp + ' ' + (index + 1)"
								:disabled="isSaving || index === 0"
								@click="moveArgument(index, -1)"
							>
								<AppIcon name="chevron-up" size="sm" decorative />
							</button>
							<button
								type="button"
								class="game-launch-config-editor__icon-button"
								data-action="argument-move-down"
								:data-index="index"
								:aria-label="copy.moveDown + ' ' + (index + 1)"
								:disabled="isSaving || index === draft.extraArgs.length - 1"
								@click="moveArgument(index, 1)"
							>
								<AppIcon name="chevron-down" size="sm" decorative />
							</button>
							<button
								type="button"
								class="game-launch-config-editor__icon-button"
								data-action="argument-remove"
								:data-index="index"
								:aria-label="copy.removeArgument + ' ' + (index + 1)"
								:disabled="isSaving"
								@click="removeArgument(index)"
							>
								×
							</button>
						</div>
					</li>
				</ol>
			</section>

			<label class="game-launch-config-editor__field">
				<span class="game-launch-config-editor__label">{{ copy.workingDirectory }}</span>
				<select
					data-action="working-directory-mode"
					:value="draft.workingDirectoryMode"
					:disabled="isSaving"
					@change="onWorkingDirectoryChange"
				>
					<option value="resource">{{ copy.resourceDirectory }}</option>
					<option value="custom">{{ copy.customDirectory }}</option>
				</select>
			</label>
			<label v-if="draft.workingDirectoryMode === 'custom'" class="game-launch-config-editor__field">
				<span class="game-launch-config-editor__label">{{ copy.customPath }}</span>
				<textarea
					:value="draft.customDirectory"
					rows="2"
					wrap="soft"
					spellcheck="false"
					data-action="working-directory-path"
					:aria-label="copy.customPath"
					:disabled="isSaving"
					@input="onCustomDirectoryInput"
				/>
			</label>

			<p v-if="draftError" class="game-launch-config-editor__notice game-launch-config-editor__notice--error" data-state="draft-error" role="alert">
				{{ draftError }}
			</p>

			<div class="game-launch-config-editor__actions game-launch-config-editor__footer">
				<button
					type="submit"
					class="game-launch-config-editor__secondary-button"
					data-action="save"
					:disabled="!canSaveDraft"
				>
					{{ t('common.save') }}
				</button>
				<button
					type="button"
					class="game-launch-config-editor__text-button"
					data-action="cancel"
					:disabled="isSaving"
					@click="requestClose"
				>
					{{ t('common.cancel') }}
				</button>
			</div>
		</form>
	</section>
</template>

<style scoped>
.game-launch-config-editor {
	display: grid;
	gap: var(--spacing-lg, 16px);
	min-width: 0;
	color: var(--text-primary);
	font-family: var(--font-family-base);
	font-size: 0.875rem;
	line-height: 1.5;
}

.game-launch-config-editor__header,
.game-launch-config-editor__field-heading,
.game-launch-config-editor__actions {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: var(--spacing-sm, 8px);
	min-width: 0;
}

.game-launch-config-editor__heading {
	min-width: 0;
}

.game-launch-config-editor__heading h2 {
	margin: 0;
	font-family: var(--font-family-art, var(--font-family-base));
	font-size: 1.25rem;
	font-weight: 600;
	line-height: 1.25;
	letter-spacing: var(--letter-spacing-title, 0.02em);
	overflow-wrap: anywhere;
}

.game-launch-config-editor__game-name {
	margin: 0 0 var(--spacing-xs, 4px);
	color: var(--text-secondary);
	font-size: 0.75rem;
	line-height: 1.5;
	overflow-wrap: anywhere;
}

.game-launch-config-editor__intro,
.game-launch-config-editor__status p,
.game-launch-config-editor__confirmation p {
	margin: var(--spacing-xs, 4px) 0 0;
}

.game-launch-config-editor__intro,
.game-launch-config-editor__hint {
	color: var(--text-secondary);
	font-size: 0.75rem;
	line-height: 1.5;
	overflow-wrap: anywhere;
}

.game-launch-config-editor__entry,
.game-launch-config-editor__status,
.game-launch-config-editor__confirmation,
.game-launch-config-editor__form {
	display: grid;
	gap: var(--spacing-md, 12px);
	min-width: 0;
}

.game-launch-config-editor__entry {
	padding: var(--spacing-md, 12px) 0;
	border-top: 1px solid var(--border-color);
	border-bottom: 1px solid var(--border-color);
}

.game-launch-config-editor__entry code {
	display: block;
	min-width: 0;
	color: var(--text-secondary);
	font-family: var(--font-family-mono, Consolas, monospace);
	font-size: 0.75rem;
	line-height: 1.5;
	overflow-wrap: anywhere;
	user-select: text;
}

.game-launch-config-editor__label {
	display: block;
	margin: 0;
	color: var(--text-primary);
	font-size: 0.875rem;
	font-weight: var(--font-weight-medium, 500);
	line-height: 1.5;
}

.game-launch-config-editor__summary {
	color: var(--text-secondary);
}

.game-launch-config-editor__field {
	display: grid;
	gap: var(--spacing-xs, 4px);
	min-width: 0;
}

.game-launch-config-editor__field-heading {
	align-items: flex-start;
}

.game-launch-config-editor__field-heading > div {
	min-width: 0;
}

.game-launch-config-editor__field-heading .game-launch-config-editor__hint {
	margin: var(--spacing-xs, 4px) 0 0;
}

.game-launch-config-editor input,
.game-launch-config-editor select,
.game-launch-config-editor textarea {
	box-sizing: border-box;
	width: 100%;
	min-width: 0;
	min-height: 44px;
	padding: var(--spacing-xs, 4px) var(--spacing-sm, 8px);
	border: 1px solid var(--border-color-input, var(--border-color));
	border-radius: var(--radius-md, 6px);
	background: var(--bg-input, var(--bg-card));
	color: var(--text-primary);
	font: inherit;
	font-size: 0.875rem;
	line-height: 1.5;
}

.game-launch-config-editor textarea {
	resize: vertical;
	overflow-wrap: anywhere;
}

.game-launch-config-editor input:focus-visible,
.game-launch-config-editor select:focus-visible,
.game-launch-config-editor textarea:focus-visible,
.game-launch-config-editor button:focus-visible {
	outline: 2px solid var(--color-primary);
	outline-offset: 2px;
}

.game-launch-config-editor input:disabled,
.game-launch-config-editor select:disabled,
.game-launch-config-editor textarea:disabled,
.game-launch-config-editor button:disabled {
	cursor: not-allowed;
	opacity: 0.58;
}

.game-launch-config-editor__argument-list {
	display: grid;
	gap: var(--spacing-sm, 8px);
	margin: 0;
	padding: 0;
	list-style: none;
}

.game-launch-config-editor__argument-list li {
	display: grid;
	gap: var(--spacing-xs, 4px);
	min-width: 0;
}

.game-launch-config-editor__argument-actions {
	display: flex;
	justify-content: flex-end;
	gap: var(--spacing-xs, 4px);
}

.game-launch-config-editor__icon-button,
.game-launch-config-editor__secondary-button,
.game-launch-config-editor__text-button {
	box-sizing: border-box;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	min-width: 44px;
	min-height: 44px;
	border: 1px solid transparent;
	border-radius: var(--radius-md, 6px);
	font: inherit;
	cursor: pointer;
}

.game-launch-config-editor__icon-button {
	border-color: var(--border-color);
	background: var(--bg-card);
	color: var(--text-primary);
	font-size: 18px;
	line-height: 1;
}

.game-launch-config-editor__secondary-button {
	padding: var(--spacing-xs, 4px) var(--spacing-md, 12px);
	border-color: var(--color-primary);
	background: var(--color-primary-soft);
	color: var(--text-primary);
	font-size: 0.875rem;
	font-weight: var(--font-weight-medium, 500);
	line-height: 1.5;
}

.game-launch-config-editor__text-button {
	padding: var(--spacing-xs, 4px) var(--spacing-sm, 8px);
	background: transparent;
	color: var(--text-secondary);
	font-size: 0.875rem;
	line-height: 1.5;
}

.game-launch-config-editor__icon-button:not(:disabled):hover,
.game-launch-config-editor__secondary-button:not(:disabled):hover,
.game-launch-config-editor__text-button:not(:disabled):hover {
	background-color: var(--color-primary-soft);
}

.game-launch-config-editor__notice,
.game-launch-config-editor__confirmation {
	padding: var(--spacing-md, 12px);
	border: 1px solid var(--border-color);
	border-radius: var(--radius-md, 6px);
	background: var(--bg-card);
	overflow-wrap: anywhere;
}

.game-launch-config-editor__notice--error {
	border-color: var(--status-error);
	background: var(--status-error-soft);
	color: var(--text-primary);
}

.game-launch-config-editor__footer {
	justify-content: flex-start;
	padding-top: var(--spacing-sm, 8px);
	border-top: 1px solid var(--border-color);
}

@media (max-width: 360px) {
	.game-launch-config-editor__actions {
		align-items: stretch;
		flex-wrap: wrap;
	}

	.game-launch-config-editor__actions > button {
		flex: 1 1 auto;
	}
}
</style>
