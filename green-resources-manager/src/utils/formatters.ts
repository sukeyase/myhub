type AccessLabels = {
  neverAccessed?: string
  justAccessed?: string
  yesterdayAccessed?: string
  accessAction?: string
}

function twoDigits(value: number): string {
  return String(value).padStart(2, '0')
}

function splitDuration(seconds: number) {
  const whole = Math.floor(seconds)
  return {
    hours: Math.floor(whole / 3600),
    minutes: Math.floor(whole / 60) % 60,
    seconds: whole % 60,
  }
}

export function formatDateTime(date: Date): string {
  if (Number.isNaN(date.getTime())) return '未知'
  const day = [date.getFullYear(), twoDigits(date.getMonth() + 1), twoDigits(date.getDate())].join('-')
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(twoDigits).join(':')
  return day + ' ' + time
}

export function formatPlayTime(seconds: number | undefined | null): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return '未游玩'
  const parts = splitDuration(seconds)
  const text = [parts.seconds + '秒']
  if (parts.hours || parts.minutes) text.unshift(parts.minutes + '分钟')
  if (parts.hours) text.unshift(parts.hours + '小时')
  return text.join(' ')
}

export function formatLastPlayed(dateString: string | undefined | null, labels?: AccessLabels): string {
  if (!dateString) return labels?.neverAccessed || '从未游玩'

  const date = new Date(dateString)
  const timestamp = date.getTime()
  if (Number.isNaN(timestamp)) return '未知'

  const minutes = Math.floor(Math.abs(Date.now() - timestamp) / 60_000)
  if (minutes < 1) return labels?.justAccessed || '刚刚'
  if (minutes < 60) return minutes + '分钟前'
  if (minutes < 1440) return Math.floor(minutes / 60) + '小时前'

  const days = Math.floor(minutes / 1440)
  if (days === 1) return labels?.yesterdayAccessed || '昨天'
  if (days < 7) return days + '天前'
  if (days < 30) return Math.floor(days / 7) + '周前'
  return formatDateTime(date)
}

export function formatDate(dateString: string | undefined | null): string {
  return dateString ? formatDateTime(new Date(dateString)) : '未知'
}

export function formatFirstPlayed(dateString: string | undefined | null): string {
  return dateString ? formatDate(dateString) : '从未游玩'
}

export function formatDuration(seconds: number | undefined | null, unknownText = '未知时长'): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return unknownText
  const parts = splitDuration(seconds)
  const columns = [parts.minutes, parts.seconds]
  if (parts.hours) columns.unshift(parts.hours)
  return columns.map(twoDigits).join(':')
}

export function formatVideoDuration(minutes: number | undefined | null, unknownText = '未知时长'): string {
  return formatDuration(minutes == null ? minutes : minutes * 60, unknownText)
}
