export interface AchievementState {
  id: string
  title: string
  description: string
  group: string
  kind: 'progress' | 'trigger'
  target: number | null
  current: number | null
  unlocked: boolean
  isHidden: boolean
  hiddenTip: string
}

interface MilestoneTrack {
  idPrefix: string
  group: string
  milestones: ReadonlyArray<readonly [number, string]>
  describe: (target: number) => string
}

const collectionMilestones = [50, 100, 500, 1000] as const

function collectionTrack(
  idPrefix: string,
  group: string,
  titles: readonly [string, string, string, string],
  describe: MilestoneTrack['describe'],
): MilestoneTrack {
  return {
    idPrefix,
    group,
    milestones: collectionMilestones.map((target, index) => [target, titles[index]] as const),
    describe,
  }
}

const tracks: readonly MilestoneTrack[] = [
  collectionTrack('image_collector', 'imageCollector', [
    '第一面影像墙', '把瞬间排成册', '五百帧的书架', '千景随手翻',
  ], target => `将${target}张图片收进库中，让喜欢的画面有处可寻。`),
  collectionTrack('game_collector', 'gameCollector', [
    '待玩的远行清单', '百款候场', '下一站随心选', '千款行囊',
  ], target => `在游戏库收录${target}款游戏，为下一次出发留下入口。`),
  collectionTrack('video_collector', 'videoCollector', [
    '小放映室开张', '今晚有得看', '五百场候选', '银幕档案室',
  ], target => `把${target}个视频归档到库中，想重温时随时找到。`),
  {
    idPrefix: 'game_time',
    group: 'gameTime',
    milestones: [
      [1, '开始留个脚印'],
      [10, '旅程已展开'],
      [20, '冒险日程表'],
      [50, '把周末装进行囊'],
      [100, '百小时纪事'],
      [500, '长途玩家手记'],
      [1000, '一千小时的地图'],
    ],
    describe: target => `累计游玩满${target}小时，myhub替你记住这些投入。`,
  },
]

type EventEntry = Pick<AchievementState, 'id' | 'group' | 'title' | 'description'> & {
  hiddenTip?: string
}

const events: readonly EventEntry[] = [
  {
    id: 'first_login',
    group: 'firstLogin',
    title: '仓库初开',
    description: '第一次打开myhub，你的收藏从这里开始安家。',
  },
  {
    id: 'serect_click',
    group: 'serectClick',
    title: '仓库的招呼',
    description: '点击一次侧栏标志，为自己的仓库打个招呼。',
    hiddenTip: '试着点一下侧栏顶部的标志。',
  },
  {
    id: 'nocturne',
    group: 'nocturne',
    title: '凌晨电台',
    description: '在凌晨一点至六点前播放音乐，让声音陪你整理收藏。',
    hiddenTip: '夜深时，为仓库留一段声音。',
  },
  {
    id: 'flash_game_collector',
    group: 'flashGameCollector',
    title: '旧格式，新抽屉',
    description: '将一款Flash游戏加入游戏库，为它留一个新的入口。',
    hiddenTip: '旧格式的小游戏，也能拥有自己的位置。',
  },
]

/** Build independent progress records; no view mutates the catalogue templates. */
export function createAchievementCatalogue(): AchievementState[] {
  const progress = tracks.flatMap(track => track.milestones.map(([target, title]) => ({
    id: `${track.idPrefix}_${target}`,
    title,
    description: track.describe(target),
    group: track.group,
    kind: 'progress' as const,
    target,
    current: 0,
    unlocked: false,
    isHidden: false,
    hiddenTip: '',
  })))

  const triggered = events.map(entry => ({
    id: entry.id,
    title: entry.title,
    description: entry.description,
    group: entry.group,
    kind: 'trigger' as const,
    target: null,
    current: null,
    unlocked: false,
    isHidden: Boolean(entry.hiddenTip),
    hiddenTip: entry.hiddenTip ?? '',
  }))

  return [...progress, ...triggered]
}
