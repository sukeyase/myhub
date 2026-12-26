'use strict'

const api = window.privateTransfer
const byId = id => document.getElementById(id)
const setup = byId('setup')
const selection = byId('selection')
const settings = byId('settings')
const controls = selection.elements
const preflight = byId('preflight')
const confirmation = byId('confirmation')
const recovery = byId('recovery')
const recoveryForm = byId('recovery-form')
const status = byId('status')
const error = byId('error')
const labels = {
  facets: '分面索引', groups: '分组', dossiers: '档案', progress: '播放进度', activity: '播放与活动记录',
  bookmarks: '书签', cover: '封面', favorites: '收藏', tags: '标签', pages: '页面索引',
  categories: '分类', folders: '目录', other: '其他关联', embeddedDependencies: '内嵌依赖'
}
const errors = {
  TRANSFER_MAINTENANCE_REQUIRED: '维护授权已结束。',
  TRANSFER_PAUSED: '存在未完成的迁移，请先恢复。',
  TRANSFER_UNSUPPORTED_SOURCE: '该来源无法迁移。',
  TRANSFER_DESTINATION_DENIED: '目标路径未获普通库授权。',
  TRANSFER_LIBRARY_MISMATCH: '库状态已变化，请结束本次维护并核对授权。',
  TRANSFER_NOT_FOUND: '没有可用的迁移对象或待恢复操作。',
  TRANSFER_CONFLICT: '存在冲突，无法迁移。',
  TRANSFER_CONFIRMATION_REQUIRED: '确认已失效，请重新预检并核对迁移条件。',
  TRANSFER_UNSUPPORTED_RELATION: '存在当前无法安全迁移的关联。',
  TRANSFER_CHANGED: '预检后资料已变化，请重新核对。',
  TRANSFER_RECOVERY_REQUIRED: '迁移服务无法完成恢复，请保持普通库暂停并由维护人员核对。'
}
let ticket
let busy = false

function resetPreview() {
  ticket = undefined
  confirmation.reset()
  confirmation.hidden = true
  byId('summary').textContent = ''
  preflight.hidden = true
  byId('affected').replaceChildren()
}

function updateChoices(reset) {
  const direction = controls.direction.value
  const backwards = direction === 'to-ordinary'
  for (const name of ['classification', 'target', 'visibility']) {
    const control = controls[name]
    if (reset) control.value = ''
    control.disabled = !direction
    for (const option of control.options) {
      if (!option.value) continue
      option.disabled = name === 'classification'
        ? backwards && option.value !== 'general'
        : option.value !== (backwards ? 'ordinary' : 'private')
      option.hidden = option.disabled
    }
  }
}

function selected() {
  return Object.fromEntries(new FormData(selection))
}

function showError(result) {
  error.textContent = errors[result?.code] ?? '迁移服务未能完成操作，请核对维护状态。'
}

async function refresh() {
  const result = await api.status()
  if (!result.ok) {
    setup.hidden = true
    recovery.hidden = true
    showError(result)
    return
  }
  document.documentElement.dataset.theme = result.theme
  document.documentElement.dataset.colorScheme = result.dark ? 'dark' : 'light'
  setup.hidden = result.recoveryAvailable || !result.directions.length
  recovery.hidden = !result.recoveryAvailable && !result.repeatAvailable
  for (const option of controls.direction.options) {
    if (!option.value) continue
    option.disabled = !result.directions.includes(option.value)
    option.hidden = option.disabled
  }
  byId('recovery-summary').textContent = result.recoveryAvailable
    ? '迁移尚未完成。恢复将沿用此前确认的目标、可见性和历史快照风险。'
    : '迁移已恢复。可再次让迁移服务核对已完成状态。'
  byId('recover').textContent = result.recoveryAvailable ? '恢复未完成迁移' : '再次核对恢复状态'
}

function showPreflight(result, options) {
  for (const [key, label] of Object.entries(labels)) {
    const row = document.createElement('div')
    const name = document.createElement('dt')
    const count = document.createElement('dd')
    name.textContent = label
    count.textContent = String(result.affected[key])
    row.append(name, count)
    byId('affected').append(row)
  }
  byId('decision').textContent = result.supported
    ? '迁移服务已核对本次关联范围。'
    : '存在当前无法安全迁移的关联，本次迁移已拦截。'
  const description = ['direction', 'classification', 'target', 'visibility'].map(key =>
    controls[key].selectedOptions[0].textContent
  )
  byId('summary').textContent = description.join(' · ')
  if (result.supported) ticket = { ...options, ticket: result.ticket }
  confirmation.hidden = !ticket
  preflight.hidden = false
  byId('preflight-title').focus()
}

async function run(work) {
  if (busy) return
  busy = true
  const fieldsets = document.querySelectorAll('fieldset')
  fieldsets.forEach(fieldset => { fieldset.disabled = true })
  byId('cancel').disabled = true
  error.textContent = ''
  status.textContent = ''
  try {
    await work()
  } catch {
    resetPreview()
    showError()
  } finally {
    fieldsets.forEach(fieldset => { fieldset.disabled = false })
    byId('cancel').disabled = false
    busy = false
  }
}

selection.addEventListener('change', event => {
  resetPreview()
  updateChoices(event.target === controls.direction)
  void run(async () => {
    const result = await api.cancel()
    if (!result.ok) showError(result)
  })
})
selection.addEventListener('submit', event => {
  event.preventDefault()
  const options = selected()
  void run(async () => {
    resetPreview()
    const result = await api.preview(options)
    if (result.ok) showPreflight(result, options)
    else {
      showError(result)
      await refresh()
    }
  })
})
confirmation.addEventListener('submit', event => {
  event.preventDefault()
  if (!ticket) return
  const reviewed = Object.fromEntries(new FormData(confirmation))
  const approval = {
    ...ticket, confirmed: true,
    historicalBackupsAcknowledged: reviewed.historicalBackupsAcknowledged === 'on',
    originalFileAcknowledged: reviewed.originalFileAcknowledged === 'on'
  }
  void run(async () => {
    resetPreview()
    const result = await api.commit(approval)
    if (result.ok && result.completed) status.textContent = '迁移已完成。'
    else showError(result)
    await refresh()
  })
})
byId('cancel').addEventListener('click', () => void run(async () => {
  resetPreview()
  const result = await api.cancel()
  if (result.ok) {
    status.textContent = '已取消预检。'
    controls.direction.focus()
  } else showError(result)
}))
recoveryForm.addEventListener('submit', event => {
  event.preventDefault()
  const confirmed = recoveryForm.elements.confirmed.checked
  void run(async () => {
    recoveryForm.reset()
    const result = await api.recover(confirmed)
    if (result.ok && result.completed) status.textContent = '迁移已恢复并完成核验。'
    else showError(result)
    await refresh()
  })
})
byId('close').addEventListener('click', () => void api.close().catch(() => {}))
void run(refresh)
