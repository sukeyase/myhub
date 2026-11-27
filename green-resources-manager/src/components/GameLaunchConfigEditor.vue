<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from './common/AppIcon.vue'
import { Game } from '../configs/resources/game.ts'
import type {
	GameLaunchConfig,
	GameLaunchConfigMode,
	GameLaunchConfigResult,
	GameLaunchEntry,
	GameLaunchEntryV3,
	GameLaunchEntryV3Location,
	GameLaunchWorkingDirectory,
} from '../types/gameLaunchConfig.ts'
import { INVALID_GAME_LAUNCH_CONFIG } from '../types/gameLaunchConfig.ts'
import type { GameLaunchToolKind, GameLaunchToolProfile } from '../types/gameLaunchTools.ts'
import { validateGameLaunchConfig } from '../utils/gameLaunchConfig.ts'
import { buildCustomGameLaunchPlan } from '../utils/customGameLaunchPlan.ts'
import type { CustomGameLaunchPlanSuccess } from '../utils/customGameLaunchPlan.ts'
import { resolveResourceAvailability } from '../services/ResourceAvailabilityService.ts'
import {
	cloneGameLaunchToolProfile,
	isCustomGameLaunchToolProfile,
	isGameLaunchToolAdapterCompatible,
	isGameLaunchToolAdapterId,
	validateGameLaunchTools,
} from '../utils/gameLaunchTools.ts'

type SaveConfigResult = { ok: boolean; code?: string }
type SaveConfig = (game: Game, config: GameLaunchConfig | null) => Promise<SaveConfigResult>
type ArgumentDraft = { id: number; value: string }
type EditorDraft = {
	mode: GameLaunchConfigMode
	toolId: string | null
	entry: GameLaunchEntry | GameLaunchEntryV3 | null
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
	localeHint: string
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
	entryHeading: string
	entryHint: string
	entryDirectory: string
	entryFile: string
	entryXp3: string
	entryUnavailable: string
	entryRequired: string
	entryMismatch: string
	entryCrossVolume: string
	entryPickFailed: string
	adapterUnconfigured: string
	adapterNotSpecified: string
	adapterMismatch: string
	customTemplateRequired: string
	customEntryHint: string
	customSelfOnly: string
	customChildTracking: string
	unsupportedEntryKind: string
	pickerBusy: string
	previewAction: string
	previewPending: string
	previewIsNotLaunch: string
	previewResourceUnavailable: string
	previewStatsFailed: string
	previewPlanFailed: string
	previewProgram: string
	previewWorkingDirectory: string
	previewArguments: string
	previewNoArguments: string
	previewEntry: string
	krkrArgumentsHint: string
	onsArgumentsHint: string
	onsArgsPriority: string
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
		localeHint: '转区启动会调用设置中指定的 Locale Emulator。启动参数使用转区工具的配置，工作目录为游戏所在目录。',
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
		entryHeading: '游戏入口',
		entryHint: '选择游戏内容目录；KRKR 也可选择 XP3。入口会按原始游戏路径所在卷保存为相对路径。',
		entryDirectory: '选择入口目录',
		entryFile: '选择入口文件',
		entryXp3: '选择 XP3 文件',
		entryUnavailable: '尚未选择入口',
		entryRequired: '请选择游戏入口。',
		entryMismatch: '入口类型与所选启动工具不兼容，请重新选择入口。',
		entryCrossVolume: '入口必须与原始游戏路径位于同一卷。',
		entryPickFailed: '未能选择入口，当前草稿没有更改。',
		adapterUnconfigured: '此启动工具尚未指定适配方式；请在设置中选择对应的官方引擎版本。',
		adapterNotSpecified: '版本未指定',
		adapterMismatch: '启动工具类型与适配方式不匹配，请先在设置中修正。',
		customTemplateRequired: '该自定义启动器尚未配置参数模板，请先在设置中编辑并保存模板。',
		customEntryHint: '自定义入口可以留空，也可选择文件或目录；跨卷入口会保存为绝对路径。',
		customSelfOnly: '只跟踪所选主程序；它另行启动的子进程暂不计入运行时长。',
		customChildTracking: '尝试自动关联启动的游戏进程；无法确定时可手动选择。确认后开始计时。',
		unsupportedEntryKind: '当前工具不支持 XP3 入口。',
		pickerBusy: '正在选择…',
		previewAction: '预览启动计划',
		previewPending: '正在解析资源并生成预览…',
		previewIsNotLaunch: '此预览只显示参数计划，不会启动程序。',
		previewResourceUnavailable: '当前无法解析原始资源。草稿仍可保存，资源可用时再预览。',
		previewStatsFailed: '无法确认原始资源是文件还是目录。草稿仍可保存，资源可用时再预览。',
		previewPlanFailed: '当前草稿无法生成启动计划。请检查程序、入口、参数和工作目录；合法配置仍可离线保存。',
		previewProgram: '程序',
		previewWorkingDirectory: '工作目录',
		previewArguments: '实际参数（每行一个）',
		previewNoArguments: '没有参数',
		previewEntry: '解析后的入口',
		krkrArgumentsHint: '每行一个项目脚本参数，将原样放在 KRKR 停止符之后传入。',
		onsArgumentsHint: '每行一个 ONS Yuri 0.7.6 选项或独立值；仅接受此版本支持的选项。',
		onsArgsPriority: '入口目录中的 ons_args 选项会优先覆盖这里的命令行选项。',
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
		localeHint: '轉區啟動會呼叫設定中指定的 Locale Emulator。啟動參數使用轉區工具的設定，工作目錄為遊戲所在目錄。',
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
		entryHeading: '遊戲入口',
		entryHint: '選擇遊戲內容目錄；KRKR 也可選擇 XP3。入口會依原始遊戲路徑所在磁碟區儲存為相對路徑。',
		entryDirectory: '選擇入口目錄',
		entryFile: '選擇入口檔案',
		entryXp3: '選擇 XP3 檔案',
		entryUnavailable: '尚未選擇入口',
		entryRequired: '請選擇遊戲入口。',
		entryMismatch: '入口類型與所選啟動工具不相容，請重新選擇入口。',
		entryCrossVolume: '入口必須與原始遊戲路徑位於同一磁碟區。',
		entryPickFailed: '無法選擇入口，目前草稿沒有變更。',
		adapterUnconfigured: '此啟動工具尚未指定適配方式；請在設定中選擇對應的官方引擎版本。',
		adapterNotSpecified: '版本未指定',
		adapterMismatch: '啟動工具類型與適配方式不相符，請先在設定中修正。',
		customTemplateRequired: '此自訂啟動器尚未設定參數範本，請先在設定中編輯並儲存範本。',
		customEntryHint: '自訂入口可留空，也可選擇檔案或目錄；跨磁碟區入口會以絕對路徑儲存。',
		customSelfOnly: '只追蹤所選主程式；它另行啟動的子程序暫不計入執行時間。',
		customChildTracking: '嘗試自動關聯啟動的遊戲程序；無法確定時可手動選擇。確認後開始計時。',
		unsupportedEntryKind: '目前工具不支援 XP3 入口。',
		pickerBusy: '正在選擇…',
		previewAction: '預覽啟動計畫',
		previewPending: '正在解析資源並產生預覽…',
		previewIsNotLaunch: '此預覽只顯示參數計畫，不會啟動程式。',
		previewResourceUnavailable: '目前無法解析原始資源。草稿仍可儲存，資源可用時再預覽。',
		previewStatsFailed: '無法確認原始資源是檔案還是目錄。草稿仍可儲存，資源可用時再預覽。',
		previewPlanFailed: '目前草稿無法產生啟動計畫。請檢查程式、入口、參數和工作目錄；有效設定仍可離線儲存。',
		previewProgram: '程式',
		previewWorkingDirectory: '工作目錄',
		previewArguments: '實際參數（每列一個）',
		previewNoArguments: '沒有參數',
		previewEntry: '解析後的入口',
		krkrArgumentsHint: '每列一個專案腳本參數，會原樣放在 KRKR 停止符之後傳入。',
		onsArgumentsHint: '每列一個 ONS Yuri 0.7.6 選項或獨立值；僅接受此版本支援的選項。',
		onsArgsPriority: '入口目錄中的 ons_args 選項會優先覆蓋這裡的命令列選項。',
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
		localeHint: 'Locale launch calls the Locale Emulator executable selected in Settings. Launch arguments come from the emulator profile. The working directory is the game folder.',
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
		entryHeading: 'Game entry',
		entryHint: 'Choose the game content directory; KRKR can also use an XP3 file. The entry is saved relative to the original game path on the same volume.',
		entryDirectory: 'Choose entry directory',
		entryFile: 'Choose entry file',
		entryXp3: 'Choose XP3 file',
		entryUnavailable: 'No entry selected',
		entryRequired: 'Choose a game entry.',
		entryMismatch: 'This entry type does not match the selected launcher. Choose another entry.',
		entryCrossVolume: 'The entry must be on the same volume as the original game path.',
		entryPickFailed: 'The entry could not be selected. Your draft was not changed.',
		adapterUnconfigured: 'This launcher has no adapter yet. Choose its official engine version in Settings.',
		adapterNotSpecified: 'version not set',
		adapterMismatch: 'The launcher kind and adapter do not match. Fix the launcher in Settings first.',
		customTemplateRequired: 'This custom launcher has no argument template yet. Edit and save its template in Settings first.',
		customEntryHint: 'A custom entry is optional. Choose a file or directory; entries on another volume are stored as absolute paths.',
		customSelfOnly: 'Only the selected root program is tracked. Child-process time is not included yet.',
		customChildTracking: 'The app will try to associate a launched game process automatically. If it cannot determine which process to use, you can choose one manually. Timing starts after you confirm.',
		unsupportedEntryKind: 'This launcher does not support an XP3 entry.',
		pickerBusy: 'Selecting…',
		previewAction: 'Preview launch plan',
		previewPending: 'Resolving the resource and building a preview…',
		previewIsNotLaunch: 'This preview shows the argument plan only. It does not launch the program.',
		previewResourceUnavailable: 'The original resource cannot be resolved now. You can save the draft and preview when it is available.',
		previewStatsFailed: 'The original resource could not be confirmed as a file or directory. You can still save the draft.',
		previewPlanFailed: 'This draft cannot produce a launch plan. Check the program, entry, arguments, and working directory; valid settings can still be saved offline.',
		previewProgram: 'Program',
		previewWorkingDirectory: 'Working directory',
		previewArguments: 'Resolved arguments (one per row)',
		previewNoArguments: 'No arguments',
		previewEntry: 'Resolved entry',
		krkrArgumentsHint: 'One project-script argument per row. Values are passed unchanged after the KRKR stop marker.',
		onsArgumentsHint: 'One ONS Yuri 0.7.6 option or separate value per row. Only options supported by this version are accepted.',
		onsArgsPriority: 'Options in ons_args under the entry directory take precedence over command-line options here.',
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
		localeHint: 'ロケール起動では設定で指定した Locale Emulator 実行ファイルを呼び出します。起動引数はエミュレーターのプロファイルを使用します。作業ディレクトリはゲームのフォルダーです。',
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
		entryHeading: 'ゲームの入口',
		entryHint: 'ゲーム内容のディレクトリを選択してください。KRKR では XP3 ファイルも選べます。入口は元のゲームパスと同じボリューム上の相対パスとして保存します。',
		entryDirectory: '入口ディレクトリを選択',
		entryFile: '入口ファイルを選択',
		entryXp3: 'XP3 ファイルを選択',
		entryUnavailable: '入口が選択されていません',
		entryRequired: 'ゲームの入口を選択してください。',
		entryMismatch: '入口の種類が選択したランチャーに対応していません。入口を選び直してください。',
		entryCrossVolume: '入口は元のゲームパスと同じボリューム上にある必要があります。',
		entryPickFailed: '入口を選択できませんでした。下書きは変更されていません。',
		adapterUnconfigured: 'このランチャーにアダプターが設定されていません。設定で公式エンジンのバージョンを選択してください。',
		adapterNotSpecified: 'バージョン未設定',
		adapterMismatch: 'ランチャーの種類とアダプターが一致しません。先に設定で修正してください。',
		customTemplateRequired: 'このカスタムランチャーには引数テンプレートがありません。先に設定で編集して保存してください。',
		customEntryHint: 'カスタム入口は省略できます。ファイルまたはディレクトリを選択してください。別ボリュームの入口は絶対パスで保存します。',
		customSelfOnly: '選択したルートプログラムだけを追跡します。子プロセスの時間はまだ含まれません。',
		customChildTracking: '起動したゲームのプロセスを自動で関連付けます。特定できない場合は手動で選択できます。確認後に計測を開始します。',
		unsupportedEntryKind: 'このランチャーは XP3 入口に対応していません。',
		pickerBusy: '選択中…',
		previewAction: '起動計画をプレビュー',
		previewPending: 'リソースを解決してプレビューを作成しています…',
		previewIsNotLaunch: '引数計画を表示するだけで、プログラムは起動しません。',
		previewResourceUnavailable: '元のリソースを解決できません。下書きは保存でき、リソースが利用可能になればプレビューできます。',
		previewStatsFailed: '元のリソースがファイルかディレクトリか確認できません。下書きは保存できます。',
		previewPlanFailed: 'この下書きから起動計画を作成できません。プログラム、入口、引数、作業ディレクトリを確認してください。有効な設定はオフラインでも保存できます。',
		previewProgram: 'プログラム',
		previewWorkingDirectory: '作業ディレクトリ',
		previewArguments: '展開後の引数（1行に1つ）',
		previewNoArguments: '引数はありません',
		previewEntry: '解決した入口',
		krkrArgumentsHint: '1行に1つのプロジェクトスクリプト引数を入力します。KRKR の停止マーカーの後にそのまま渡されます。',
		onsArgumentsHint: '1行に1つの ONS Yuri 0.7.6 オプションまたは値を入力します。このバージョンが対応する項目だけ受け付けます。',
		onsArgsPriority: '入口ディレクトリにある ons_args のオプションは、ここで設定したコマンドラインより優先されます。',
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
const draftRevision = ref(0)
const nextArgumentId = ref(0)
const nextAttemptId = ref(0)
const pickerPending = ref(false)
const previewPending = ref(false)
const previewError = ref('')
const previewPlan = shallowRef<CustomGameLaunchPlanSuccess | null>(null)
const entryError = ref('')
let pickerRequest = 0
let previewRequest = 0

const copy = computed(() => {
	const current = locale.value
	if (current.startsWith('en')) return COPY.en
	if (current.startsWith('ja')) return COPY.ja
	if (current === 'zh-TW') return COPY['zh-TW']
	return COPY['zh-CN']
})

type AbsolutePathParts = { root: string; segments: string[] }

function splitAbsolutePath(value: string): AbsolutePathParts | null {
	let normalized = value.replace(/\//g, '\\')
	if (normalized.startsWith('\\\\?\\UNC\\')) {
		normalized = '\\\\' + normalized.slice(8)
	} else if (normalized.startsWith('\\\\?\\')) {
		normalized = normalized.slice(4)
	}

	let root = ''
	let remainder = ''
	const drive = normalized.match(/^([a-zA-Z]:)\\(.*)$/)
	if (drive) {
		root = drive[1]?.toLowerCase() ?? ''
		remainder = drive[2] ?? ''
	} else {
		const network = normalized.match(/^\\\\([^\\]+)\\([^\\]+)(?:\\(.*))?$/)
		if (network) {
			root = `\\\\${network[1]?.toLowerCase()}\\${network[2]?.toLowerCase()}`
			remainder = network[3] ?? ''
		} else if (normalized.startsWith('\\')) {
			root = '\\'
			remainder = normalized.slice(1)
		} else {
			return null
		}
	}

	const segments: string[] = []
	for (const segment of remainder.split(/\\+/)) {
		if (!segment || segment === '.') continue
		if (segment === '..') {
			if (segments.length > 0) segments.pop()
			continue
		}
		segments.push(segment)
	}
	return { root, segments }
}

function relativeEntryPath(resourcePath: string, selectedPath: string): string | null {
	const anchor = splitAbsolutePath(resourcePath)
	const selected = splitAbsolutePath(selectedPath)
	if (!anchor || !selected || anchor.root !== selected.root || anchor.segments.length === 0) return null

	const base = anchor.segments.slice(0, -1)
	let commonLength = 0
	while (
		commonLength < base.length &&
		commonLength < selected.segments.length &&
		base[commonLength]?.toLowerCase() === selected.segments[commonLength]?.toLowerCase()
	) {
		commonLength += 1
	}

	const relativeParts = [
		...base.slice(commonLength).map(() => '..'),
		...selected.segments.slice(commonLength),
	]
	return relativeParts.length === 0 ? '.' : relativeParts.join('\\')
}

function cloneEntry(entry: GameLaunchEntry | GameLaunchEntryV3 | null): GameLaunchEntry | GameLaunchEntryV3 | null {
	if (!entry) return null
	return 'location' in entry
		? {
			kind: entry.kind,
			location: entry.location.base === 'absolute'
				? { base: 'absolute', path: entry.location.path }
				: { base: 'resource-directory', relativePath: entry.location.relativePath },
		}
		: { kind: entry.kind, relativePath: entry.relativePath }
}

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
const selectedToolProfile = computed(() => (
	toolProfiles.value.find((profile) => profile.id === currentToolId.value) ?? null
))
const selectedCustomProfile = computed(() => {
	const profile = selectedToolProfile.value
	return profile && isCustomGameLaunchToolProfile(profile) ? profile : null
})
const selectedToolAdapter = computed(() => {
	const profile = selectedToolProfile.value
	if (!profile || !('adapterId' in profile)) return null
	const adapterId = profile.adapterId
	return isGameLaunchToolAdapterId(adapterId) ? adapterId : null
})
const selectedToolAdapterIsMismatched = computed(() => {
	const profile = selectedToolProfile.value
	return Boolean(profile && !isGameLaunchToolAdapterCompatible(profile.kind, selectedToolAdapter.value))
})
const entryKindIsCompatible = computed(() => {
	const entry = draft.value?.entry
	const profile = selectedToolProfile.value
	if (!entry || !profile) return true
	if ('location' in entry) return profile.kind === 'custom'
	if (profile.kind === 'custom') return false
	if (entry.kind === 'xp3') return profile.kind === 'krkr'
	return entry.kind === 'directory'
})
const entryArgumentHint = computed(() => {
	if (selectedToolAdapter.value === 'onsyuri-0.7.6') {
		return `${copy.value.onsArgumentsHint} ${copy.value.onsArgsPriority}`
	}
	if (selectedToolAdapter.value === 'krkrz-1.4.0r2') return copy.value.krkrArgumentsHint
	return copy.value.argumentHint
})
const entrySummary = computed(() => {
	const entry = draft.value?.entry
	if (!entry) return copy.value.entryUnavailable
	const path = 'location' in entry
		? entry.location.base === 'absolute' ? entry.location.path : entry.location.relativePath
		: entry.relativePath
	return `${entry.kind} — ${path}`
})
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

function markDraftChanged(): void {
	draftRevision.value += 1
	previewRequest += 1
	previewPending.value = false
	previewError.value = ''
	previewPlan.value = null
}

function cloneDraft(value: EditorDraft): EditorDraft {
	return {
		mode: value.mode,
		toolId: value.toolId,
		entry: cloneEntry(value.entry),
		extraArgs: value.extraArgs.map((argument) => ({ ...argument })),
		workingDirectoryMode: value.workingDirectoryMode,
		customDirectory: value.customDirectory,
	}
}

function isCurrentPreview(
	game: Game,
	generation: number,
	revision: number,
	request: number,
): boolean {
	return request === previewRequest &&
		props.visible &&
		props.game === game &&
		editGeneration.value === generation &&
		draftRevision.value === revision &&
		draft.value !== null &&
		!isSaving.value
}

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

function toolProfileLabel(profile: GameLaunchToolProfile): string {
	if (profile.kind === 'custom') return `${profile.label} (${copy.value.tool})`
	const adapterId = 'adapterId' in profile ? profile.adapterId : null
	const adapterName = adapterId ?? copy.value.adapterNotSpecified
	return `${profile.label} (${toolKindLabel(profile.kind)} — ${adapterName})`
}

const loadedSummary = computed(() => (
	loadedConfig.value ? modeLabel(loadedConfig.value.mode) : ''
))

function newDraft(config: GameLaunchConfig | null): EditorDraft {
	const workingDirectory: GameLaunchWorkingDirectory =
		config?.workingDirectory ?? { mode: 'resource' }
	const selectedProfile = config?.mode === 'tool'
		? toolProfiles.value.find((profile) => profile.id === config.toolId) ?? null
		: null
	const selectedCustomProfile = selectedProfile?.kind === 'custom'
	return {
		mode: config?.mode ?? 'direct',
		toolId: config?.mode === 'tool' ? config.toolId : null,
		entry: config?.mode === 'tool' && config.version === 3
			? cloneEntry(config.entry)
			: config?.mode === 'tool' && config.version === 2 && !selectedCustomProfile
				? cloneEntry(config.entry)
				: null,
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
	draftRevision.value += 1
	pickerRequest += 1
	previewRequest += 1
	pickerPending.value = false
	previewPending.value = false
	previewError.value = ''
	previewPlan.value = null
	entryError.value = ''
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

watch(
	() => props.launchTools,
	() => {
		previewRequest += 1
		previewPending.value = false
		previewError.value = ''
		previewPlan.value = null
	},
	{ flush: 'sync' },
)

onUnmounted(() => {
	editGeneration.value += 1
	draftRevision.value += 1
	pickerRequest += 1
	previewRequest += 1
	pickerPending.value = false
	previewPending.value = false
	previewError.value = ''
	previewPlan.value = null
	entryError.value = ''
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
	entryError.value = ''
	draft.value = newDraft(loadedConfig.value)
	markDraftChanged()
}

function confirmReplaceInvalid(): void {
	if (loadedStatus.value !== 'invalid' || !showReplaceConfirmation.value) return
	editGeneration.value += 1
	hasSaveError.value = false
	showReplaceConfirmation.value = false
	showClearConfirmation.value = false
	entryError.value = ''
	draft.value = newDraft(null)
	markDraftChanged()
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
	draftRevision.value += 1
	pickerRequest += 1
	previewRequest += 1
	pickerPending.value = false
	previewPending.value = false
	previewError.value = ''
	previewPlan.value = null
	entryError.value = ''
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
	pickerRequest += 1
	pickerPending.value = false
	draft.value.mode = value
	if (value === 'tool' && draft.value.toolId === null) draft.value.toolId = ''
	hasSaveError.value = false
	markDraftChanged()
}

function onWorkingDirectoryChange(event: Event): void {
	const value = (event.target as HTMLSelectElement | null)?.value
	if (!draft.value || (value !== 'resource' && value !== 'custom')) return
	draft.value.workingDirectoryMode = value
	hasSaveError.value = false
	markDraftChanged()
}

function onToolChange(event: Event): void {
	if (!draft.value) return
	pickerRequest += 1
	pickerPending.value = false
	entryError.value = ''
	const toolId = (event.target as HTMLSelectElement | null)?.value ?? ''
	draft.value.toolId = toolId
	const selectedProfile = toolProfiles.value.find((profile) => profile.id === toolId)
	if (selectedProfile?.kind === 'custom' && draft.value.entry && !('location' in draft.value.entry)) {
		draft.value.entry = null
	}
	hasSaveError.value = false
	markDraftChanged()
}

function isCurrentEntryPicker(game: Game, generation: number, revision: number, request: number): boolean {
	return request === pickerRequest &&
		props.visible &&
		props.game === game &&
		editGeneration.value === generation &&
		draftRevision.value === revision &&
		draft.value?.mode === 'tool' &&
		!isSaving.value
}

type PortablePathParts = { root: string; segments: string[]; separator: '\\' | '/' }

function splitPortablePath(value: string): PortablePathParts | null {
	if (value.startsWith('/') && !value.startsWith('//')) {
		const segments: string[] = []
		for (const segment of value.slice(1).split(/\/+/)) {
			if (!segment || segment === '.') continue
			if (segment === '..') {
				if (segments.length > 0) segments.pop()
				continue
			}
			segments.push(segment)
		}
		return { root: '/', segments, separator: '/' }
	}
	const windows = splitAbsolutePath(value)
	return windows ? { ...windows, separator: '\\' } : null
}

function absolutePathFromParts(parts: PortablePathParts, segments: string[]): string {
	if (parts.separator === '/') return segments.length ? '/' + segments.join('/') : '/'
	const prefix = parts.root.endsWith('\\') ? parts.root : parts.root + '\\'
	return segments.length ? prefix + segments.join('\\') : prefix
}

function resourceDirectoryFromPath(path: string, isDirectory: boolean): string | null {
	const parts = splitPortablePath(path)
	if (!parts) return null
	const segments = isDirectory ? parts.segments : parts.segments.slice(0, -1)
	return absolutePathFromParts(parts, segments)
}

function relativePathFromPortableDirectory(resourceDirectory: string, selectedPath: string): string | null {
	const base = splitPortablePath(resourceDirectory)
	const selected = splitPortablePath(selectedPath)
	const sameRoot = base && selected && (base.separator === '\\'
		? base.root.toLowerCase() === selected.root.toLowerCase()
		: base.root === selected.root)
	if (!base || !selected || !sameRoot || base.separator !== selected.separator) return null
	let commonLength = 0
	while (
		commonLength < base.segments.length &&
		commonLength < selected.segments.length &&
		(base.separator === '\\'
			? base.segments[commonLength]?.toLowerCase() === selected.segments[commonLength]?.toLowerCase()
			: base.segments[commonLength] === selected.segments[commonLength])
	) commonLength += 1
	const segments = [
		...base.segments.slice(commonLength).map(() => '..'),
		...selected.segments.slice(commonLength),
	]
	return segments.length ? segments.join(base.separator) : '.'
}

async function customEntryLocation(
	game: Game,
	selectedPath: string,
	generation: number,
	revision: number,
	request: number,
): Promise<GameLaunchEntryV3Location | null> {
	const absolute = (): GameLaunchEntryV3Location => ({ base: 'absolute', path: selectedPath })
	try {
		const availability = await resolveResourceAvailability(game.storageBinding.value, game.resourcePath.value)
		if (!isCurrentEntryPicker(game, generation, revision, request)) return null
		if (!availability.success || availability.status !== 'AVAILABLE') return absolute()
		const api = typeof window !== 'undefined' ? window.electronAPI : undefined
		if (typeof api?.getFileStats !== 'function') return absolute()
		const stats = await api.getFileStats(availability.resolvedPath)
		if (!isCurrentEntryPicker(game, generation, revision, request)) return null
		const isFile = stats.success && stats.isFile === true
		const isDirectory = stats.success && stats.isDirectory === true
		if (isFile === isDirectory) return absolute()
		const resourceDirectory = resourceDirectoryFromPath(availability.resolvedPath, isDirectory)
		const relativePath = resourceDirectory
			? relativePathFromPortableDirectory(resourceDirectory, selectedPath)
			: null
		return relativePath === null
			? absolute()
			: { base: 'resource-directory', relativePath }
	} catch {
		return isCurrentEntryPicker(game, generation, revision, request) ? absolute() : null
	}
}

async function pickEntry(kind: 'directory' | 'file' | 'xp3'): Promise<void> {
	const game = props.game
	if (
		!props.visible || !game || !draft.value || draft.value.mode !== 'tool' ||
		isSaving.value || pickerPending.value
	) return
	const isCustomEntry = selectedToolProfile.value?.kind === 'custom'
	if (isCustomEntry && !selectedCustomProfile.value) {
		entryError.value = copy.value.customTemplateRequired
		return
	}
	if (kind === 'xp3' && selectedToolProfile.value?.kind !== 'krkr') {
		entryError.value = copy.value.unsupportedEntryKind
		return
	}
	if (kind === 'file' && !isCustomEntry) {
		entryError.value = copy.value.unsupportedEntryKind
		return
	}

	const api = typeof window !== 'undefined' ? window.electronAPI : undefined
	if (!api || (kind === 'directory' && typeof api.selectFolder !== 'function') ||
		((kind === 'xp3' || kind === 'file') && typeof api.selectFileWithExtensions !== 'function')) {
		entryError.value = copy.value.entryPickFailed
		return
	}

	const generation = editGeneration.value
	const revision = draftRevision.value
	const request = ++pickerRequest
	pickerPending.value = true
	entryError.value = ''
	try {
		let selectedPath: string | null = null
		if (kind === 'directory') {
			const selected = await api.selectFolder()
			if (!isCurrentEntryPicker(game, generation, revision, request)) return
			if (!selected.success) {
				entryError.value = copy.value.entryPickFailed
				return
			}
			selectedPath = selected.path ?? null
		} else {
			const filters = kind === 'xp3'
				? [{ name: 'KRKR XP3', extensions: ['xp3'] }]
				: [{ name: 'All files', extensions: ['*'] }]
			selectedPath = await api.selectFileWithExtensions(filters, null, copy.value.entryFile)
			if (!isCurrentEntryPicker(game, generation, revision, request)) return
		}
		if (!selectedPath) return
		if (kind === 'xp3' && !selectedPath.toLowerCase().endsWith('.xp3')) {
			entryError.value = copy.value.unsupportedEntryKind
			return
		}

		if (isCustomEntry) {
			const location = await customEntryLocation(game, selectedPath, generation, revision, request)
			if (!isCurrentEntryPicker(game, generation, revision, request)) return
			if (!location) return
			draft.value.entry = { kind: kind as 'file' | 'directory', location }
		} else {
			const relativePath = relativeEntryPath(game.resourcePath.value, selectedPath)
			if (relativePath === null) {
				entryError.value = copy.value.entryCrossVolume
				return
			}
			draft.value.entry = { kind: kind as 'directory' | 'xp3', relativePath }
		}
		entryError.value = ''
		hasSaveError.value = false
		markDraftChanged()
	} catch {
		if (isCurrentEntryPicker(game, generation, revision, request)) {
			entryError.value = copy.value.entryPickFailed
		}
	} finally {
		if (request === pickerRequest) pickerPending.value = false
	}
}

function onArgumentInput(index: number, event: Event): void {
	const argument = draft.value?.extraArgs[index]
	if (!argument) return
	argument.value = (event.target as HTMLInputElement | HTMLTextAreaElement | null)?.value ?? ''
	hasSaveError.value = false
	markDraftChanged()
}

function onCustomDirectoryInput(event: Event): void {
	if (!draft.value) return
	draft.value.customDirectory = (event.target as HTMLTextAreaElement | null)?.value ?? ''
	hasSaveError.value = false
	markDraftChanged()
}

function addArgument(): void {
	if (!draft.value || isSaving.value) return
	draft.value.extraArgs.push({ id: nextArgumentId.value++, value: '' })
	hasSaveError.value = false
	markDraftChanged()
}

function moveArgument(index: number, direction: -1 | 1): void {
	if (!draft.value || isSaving.value) return
	const destination = index + direction
	if (destination < 0 || destination >= draft.value.extraArgs.length) return
	const [argument] = draft.value.extraArgs.splice(index, 1)
	if (!argument) return
	draft.value.extraArgs.splice(destination, 0, argument)
	hasSaveError.value = false
	markDraftChanged()
}

function removeArgument(index: number): void {
	if (!draft.value || isSaving.value) return
	draft.value.extraArgs.splice(index, 1)
	hasSaveError.value = false
	markDraftChanged()
}

function unchangedLegacyToolConfig(value: EditorDraft): GameLaunchConfig | null {
	const config = loadedConfig.value
	if (
		toolValidation.value.ok ||
		!config ||
		config.version !== 1 ||
		config.mode !== 'tool' ||
		value.mode !== 'tool' ||
		value.toolId !== config.toolId ||
		value.entry !== null ||
		entryError.value
	) {
		return null
	}

	const sameArguments = value.extraArgs.length === config.extraArgs.length &&
		value.extraArgs.every((argument, index) => argument.value === config.extraArgs[index])
	const sameWorkingDirectory = config.workingDirectory.mode === 'resource'
		? value.workingDirectoryMode === 'resource'
		: value.workingDirectoryMode === 'custom' &&
			value.customDirectory === config.workingDirectory.path
	return sameArguments && sameWorkingDirectory ? config : null
}

function makeConfigInput(value: EditorDraft): unknown {
	const legacyConfig = unchangedLegacyToolConfig(value)
	if (legacyConfig) return legacyConfig

	const workingDirectory: GameLaunchWorkingDirectory =
		value.workingDirectoryMode === 'resource'
			? { mode: 'resource' }
			: { mode: 'custom', path: value.customDirectory }
	const common = {
		extraArgs: value.extraArgs.map((argument) => argument.value),
		workingDirectory,
	}
	if (value.mode === 'tool') {
		if (selectedToolProfile.value?.kind === 'custom') {
			return {
				...common,
				version: 3,
				mode: 'tool',
				toolId: value.toolId ?? '',
				entry: value.entry && 'location' in value.entry ? cloneEntry(value.entry) : null,
			}
		}
		return {
			...common,
			version: 2,
			mode: 'tool',
			toolId: value.toolId ?? '',
			entry: value.entry && !('location' in value.entry) ? cloneEntry(value.entry) : null,
		}
	}
	return { ...common, version: 1, mode: value.mode }
}

const draftValidation = computed(() => (
	draft.value ? validateGameLaunchConfig(makeConfigInput(draft.value)) : null
))

const draftError = computed(() => {
	if (!draft.value) return ''
	if (draft.value.mode === 'tool' && entryError.value) return entryError.value
	if (unchangedLegacyToolConfig(draft.value)) return ''
	if (draft.value.mode === 'tool' && !(draft.value.toolId ?? '').trim()) {
		return copy.value.toolRequired
	}
	if (draft.value.mode === 'tool' && currentToolIsMissing.value) {
		return copy.value.missingTool
	}
	if (draft.value.mode === 'tool' && selectedToolProfile.value?.kind === 'custom' && !selectedCustomProfile.value) {
		return copy.value.customTemplateRequired
	}
	if (draft.value.mode === 'tool' && selectedToolAdapterIsMismatched.value) {
		return copy.value.adapterMismatch
	}
	if (draft.value.mode === 'tool' && draft.value.entry && !entryKindIsCompatible.value) {
		return copy.value.entryMismatch
	}
	if (draft.value.mode === 'tool' && selectedToolProfile.value?.kind === 'custom' &&
		draft.value.entry && !('location' in draft.value.entry)) {
		return copy.value.entryMismatch
	}
	if (draft.value.mode === 'tool' && selectedToolProfile.value?.kind !== 'custom' && !draft.value.entry) {
		return copy.value.entryRequired
	}
	if (draftValidation.value?.ok) return ''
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
		!pickerPending.value &&
		!draftError.value &&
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

function customPreviewFailure(code: string): string {
	if (code === 'CUSTOM_TEMPLATE_REQUIRED') return copy.value.customTemplateRequired
	return copy.value.previewPlanFailed
}

async function previewCustomLaunchPlan(): Promise<void> {
	const game = props.game
	const currentDraft = draft.value
	const profile = selectedCustomProfile.value
	if (
		!props.visible || !game || !currentDraft || currentDraft.mode !== 'tool' || !profile ||
		isSaving.value || pickerPending.value || previewPending.value
	) return

	const profileResult = cloneGameLaunchToolProfile(profile)
	if (!profileResult.ok || profileResult.value.kind !== 'custom' || !('customLaunch' in profileResult.value)) {
		previewError.value = copy.value.customTemplateRequired
		previewPlan.value = null
		return
	}
	const draftSnapshot = cloneDraft(currentDraft)
	const configResult = validateGameLaunchConfig(makeConfigInput(draftSnapshot))
	if (
		!configResult.ok || !configResult.value ||
		configResult.value.version !== 3 || configResult.value.mode !== 'tool'
	) {
		previewError.value = copy.value.previewPlanFailed
		previewPlan.value = null
		return
	}

	const generation = editGeneration.value
	const revision = draftRevision.value
	const request = ++previewRequest
	previewPending.value = true
	previewError.value = ''
	previewPlan.value = null
	let previewStage: 'resource' | 'stats' | 'plan' = 'resource'
	try {
		const availability = await resolveResourceAvailability(game.storageBinding.value, game.resourcePath.value)
		if (!isCurrentPreview(game, generation, revision, request)) return
		if (!availability.success || availability.status !== 'AVAILABLE') {
			previewError.value = copy.value.previewResourceUnavailable
			return
		}

		const api = typeof window !== 'undefined' ? window.electronAPI : undefined
		previewStage = 'stats'
		if (typeof api?.getFileStats !== 'function') {
			previewError.value = copy.value.previewStatsFailed
			return
		}
		const stats = await api.getFileStats(availability.resolvedPath)
		if (!isCurrentPreview(game, generation, revision, request)) return
		const isFile = stats.success && stats.isFile === true
		const isDirectory = stats.success && stats.isDirectory === true
		if (isFile === isDirectory) {
			previewError.value = copy.value.previewStatsFailed
			return
		}

		previewStage = 'plan'
		const plan = buildCustomGameLaunchPlan({
			profile: profileResult.value,
			config: configResult.value,
			resolvedResourcePath: availability.resolvedPath,
			resourceKind: isFile ? 'file' : 'directory',
		})
		if (!isCurrentPreview(game, generation, revision, request)) return
		if (plan.ok === false) {
			previewError.value = customPreviewFailure(plan.code)
			return
		}
		previewPlan.value = plan
	} catch {
		if (isCurrentPreview(game, generation, revision, request)) {
			previewError.value = previewStage === 'resource'
				? copy.value.previewResourceUnavailable
				: previewStage === 'stats'
					? copy.value.previewStatsFailed
					: copy.value.previewPlanFailed
		}
	} finally {
		if (request === previewRequest) previewPending.value = false
	}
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
			<p v-if="loadedConfig?.mode === 'locale'" class="game-launch-config-editor__hint" data-state="saved-locale-hint">
				{{ copy.localeHint }}
			</p>
			<p v-if="loadedConfig?.mode === 'tool' && selectedToolProfile" class="game-launch-config-editor__hint" data-state="saved-tool-profile">
				{{ toolProfileLabel(selectedToolProfile) }}
			</p>
			<p v-if="loadedConfig?.mode === 'tool' && currentToolIsMissing" class="game-launch-config-editor__hint" data-state="missing-tool-hint">
				{{ copy.missingTool }}
			</p>
			<p v-else-if="loadedConfig?.mode === 'tool' && loadedConfig.version === 1" class="game-launch-config-editor__hint" data-state="legacy-tool-entry-hint">
				{{ copy.entryRequired }}
			</p>
			<p v-else-if="loadedConfig?.mode === 'tool' && loadedConfig.version === 2" class="game-launch-config-editor__hint" data-state="saved-tool-entry">
				{{ copy.entryHeading }}: {{ loadedConfig.entry.kind }} — {{ loadedConfig.entry.relativePath }}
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
			<p v-if="draft.mode === 'locale'" class="game-launch-config-editor__hint" data-state="locale-launch-hint">
				{{ copy.localeHint }}
			</p>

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
						{{ toolProfileLabel(profile) }}
					</option>
				</select>
				<span v-if="currentToolIsMissing" class="game-launch-config-editor__hint" data-state="missing-tool-hint">
					{{ copy.missingTool }}
				</span>
				<span v-else-if="toolProfiles.length === 0 && !hasInvalidToolData" class="game-launch-config-editor__hint">
					{{ copy.noTools }}
				</span>
			</label>

			<section v-if="draft.mode === 'tool'" class="game-launch-config-editor__field" data-state="tool-entry-picker">
				<div class="game-launch-config-editor__field-heading">
					<div>
						<h3 class="game-launch-config-editor__label">{{ copy.entryHeading }}</h3>
						<p class="game-launch-config-editor__hint">
							{{ selectedToolProfile?.kind === 'custom' ? copy.customEntryHint : copy.entryHint }}
						</p>
					</div>
				</div>
				<p class="game-launch-config-editor__hint" data-state="entry-preview">
					{{ entrySummary }}
				</p>
				<p
					v-if="selectedToolProfile?.kind === 'custom' && !selectedCustomProfile"
					class="game-launch-config-editor__hint"
					data-state="custom-template-required"
				>
					{{ copy.customTemplateRequired }}
				</p>
				<p
					v-else-if="selectedCustomProfile?.customLaunch.lifecycle === 'self'"
					class="game-launch-config-editor__hint"
					data-state="custom-self-only"
				>
					{{ copy.customSelfOnly }}
				</p>
				<p
					v-else-if="selectedCustomProfile?.customLaunch.lifecycle === 'child'"
					class="game-launch-config-editor__hint"
					data-state="custom-child-tracking"
				>
					{{ copy.customChildTracking }}
				</p>
				<p
					v-else-if="selectedToolProfile && !selectedToolAdapter"
					class="game-launch-config-editor__hint"
					data-state="adapter-unconfigured"
				>
					{{ copy.adapterUnconfigured }}
				</p>
				<div class="game-launch-config-editor__actions">
					<button
						type="button"
						class="game-launch-config-editor__secondary-button"
						data-action="entry-directory"
						:disabled="isSaving || pickerPending"
						@click="pickEntry('directory')"
					>
						{{ pickerPending ? copy.pickerBusy : copy.entryDirectory }}
					</button>
					<button
						v-if="selectedCustomProfile"
						type="button"
						class="game-launch-config-editor__secondary-button"
						data-action="entry-file"
						:disabled="isSaving || pickerPending"
						@click="pickEntry('file')"
					>
						{{ pickerPending ? copy.pickerBusy : copy.entryFile }}
					</button>
					<button
						v-if="selectedToolProfile?.kind === 'krkr'"
						type="button"
						class="game-launch-config-editor__secondary-button"
						data-action="entry-xp3"
						:disabled="isSaving || pickerPending"
						@click="pickEntry('xp3')"
					>
						{{ pickerPending ? copy.pickerBusy : copy.entryXp3 }}
					</button>
				</div>
				<div v-if="selectedCustomProfile" class="game-launch-config-editor__custom-preview">
					<p class="game-launch-config-editor__hint">{{ copy.previewIsNotLaunch }}</p>
					<button
						type="button"
						class="game-launch-config-editor__secondary-button"
						data-action="custom-preview"
						:disabled="isSaving || pickerPending || previewPending"
						@click="previewCustomLaunchPlan"
					>
						{{ copy.previewAction }}
					</button>
					<p v-if="previewPending" class="game-launch-config-editor__hint" role="status" aria-live="polite">
						{{ copy.previewPending }}
					</p>
					<p v-else-if="previewError" class="game-launch-config-editor__notice game-launch-config-editor__notice--error" data-state="custom-preview-error" role="alert">
						{{ previewError }}
					</p>
					<div v-if="previewPlan" class="game-launch-config-editor__plan-preview" data-state="custom-plan-preview">
						<dl>
							<div>
								<dt>{{ copy.previewProgram }}</dt>
								<dd><code>{{ previewPlan.executablePath }}</code></dd>
							</div>
							<div>
								<dt>{{ copy.previewWorkingDirectory }}</dt>
								<dd><code>{{ previewPlan.cwd }}</code></dd>
							</div>
							<div v-if="previewPlan.entryPath">
								<dt>{{ copy.previewEntry }}</dt>
								<dd><code>{{ previewPlan.entryPath }}</code></dd>
							</div>
							<div>
								<dt>{{ copy.previewArguments }}</dt>
								<dd v-if="previewPlan.args.length === 0">{{ copy.previewNoArguments }}</dd>
								<dd v-else>
									<ol>
										<li v-for="(argument, index) in previewPlan.args" :key="index"><code>{{ argument }}</code></li>
									</ol>
								</dd>
							</div>
						</dl>
					</div>
				</div>
			</section>

			<section v-if="draft.mode !== 'locale'" class="game-launch-config-editor__field" aria-labelledby="game-launch-args-label">
				<div class="game-launch-config-editor__field-heading">
					<div>
						<h3 id="game-launch-args-label" class="game-launch-config-editor__label">
							{{ copy.extraArguments }}
						</h3>
						<p class="game-launch-config-editor__hint">{{ draft.mode === 'tool' ? entryArgumentHint : copy.argumentHint }}</p>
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

			<label v-if="draft.mode !== 'locale'" class="game-launch-config-editor__field">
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
			<label v-if="draft.mode !== 'locale' && draft.workingDirectoryMode === 'custom'" class="game-launch-config-editor__field">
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

.game-launch-config-editor__custom-preview {
	display: grid;
	gap: var(--spacing-sm, 8px);
	min-width: 0;
	padding: var(--spacing-md, 12px);
	border: 1px solid color-mix(in srgb, var(--border-color) 78%, var(--color-primary));
	border-radius: var(--radius-md, 6px);
	background: color-mix(in srgb, var(--bg-card) 94%, var(--color-primary-soft));
}

.game-launch-config-editor__custom-preview > .game-launch-config-editor__hint {
	margin: 0;
}

.game-launch-config-editor__plan-preview {
	min-width: 0;
	padding-top: var(--spacing-sm, 8px);
	border-top: 1px solid var(--border-color);
}

.game-launch-config-editor__plan-preview dl {
	display: grid;
	gap: var(--spacing-sm, 8px);
	min-width: 0;
	margin: 0;
}

.game-launch-config-editor__plan-preview dl > div {
	display: grid;
	gap: var(--spacing-xs, 4px);
	min-width: 0;
}

.game-launch-config-editor__plan-preview dt {
	color: var(--text-secondary);
	font-size: 0.75rem;
	line-height: 1.5;
}

.game-launch-config-editor__plan-preview dd {
	min-width: 0;
	margin: 0;
	color: var(--text-primary);
	font-size: 0.8rem;
	line-height: 1.5;
	overflow-wrap: anywhere;
}

.game-launch-config-editor__plan-preview code {
	font-family: var(--font-family-mono, Consolas, monospace);
	font-size: 0.78rem;
	user-select: text;
}

.game-launch-config-editor__plan-preview ol {
	display: grid;
	gap: var(--spacing-xs, 4px);
	margin: 0;
	padding-inline-start: 1.35rem;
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

	.game-launch-config-editor__custom-preview > button {
		width: 100%;
	}
}
</style>
