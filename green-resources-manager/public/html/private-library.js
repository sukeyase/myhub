'use strict'

const api = window.privateLibrary
const panel = document.getElementById('panel')
const sections = [...panel.querySelectorAll('section')]
const status = document.getElementById('status')
const error = document.getElementById('error')
const code = document.getElementById('code')
const heading = document.getElementById('heading')
let busy = false
let closing = false
const idleSelect = document.getElementById('private-idle')
const idleSave = document.getElementById('private-idle-save')
let idleMinutes = 5
let lastActivity = -Infinity

const importPanel = document.getElementById('private-import')
const importForm = document.getElementById('private-import-form')
const importResult = document.getElementById('private-import-result')
const importConfirm = document.getElementById('private-import-confirm')
const importCancel = document.getElementById('private-import-cancel')
const importTotals = document.getElementById('private-import-totals')
const importRows = document.getElementById('private-import-rows')
const labels = { general: '一般', adult: '成人', unknown: '待审', managed: '加密副本', reference: '仅引用' }
const importScope = document.getElementById('private-import-scope')
const importPagination = document.getElementById('private-import-pagination')
const importPage = document.getElementById('private-import-page')
const importPrev = document.getElementById('private-import-prev')
const importNext = document.getElementById('private-import-next')
let importAvailable = false
let importPhase = 'idle'
let importToken
let listingVersion = 0
let currentPage = 0
let backupState
let backupUnlocked = false
let backupPreview
const backupOpen = document.getElementById('private-backup-open')
const backupForm = document.getElementById('private-backup-form')
const backupResult = document.getElementById('private-backup-result')
const backupSubmit = document.getElementById('private-backup-submit')
const backupConfirm = document.getElementById('private-backup-confirm')
const backupScopes = { index: '仅索引', attachments: '索引与附件', 'managed-media': '索引、附件与受管媒体' }
const maintenanceMessages = {
  create: '已制备加密备份。私密库已锁定。',
  restore: '已恢复备份。私密库已锁定。',
  rollback: '已回退到上一个库。私密库已锁定。'
}

function setImportPhase(phase) {
  importPhase = phase
  idleSelect.disabled = idleSave.disabled = busy || phase !== 'idle'
  importConfirm.hidden = phase !== 'ready'
  importCancel.hidden = phase !== 'ready' && phase !== 'preview'
  for (const input of importForm.elements) input.disabled = phase !== 'idle'
  importScope.disabled = phase !== 'idle'
  backupOpen.disabled = busy || phase !== 'idle'
  importPagination.inert = phase !== 'idle'
  importRows.inert = phase !== 'idle'
  for (const button of document.querySelectorAll('#unlocked [data-view], #private-catalog-open')) button.disabled = busy || phase !== 'idle'
}

function clearImport() {
  listingVersion += 1
  importToken = undefined
  importResult.textContent = ''
  importRows.replaceChildren()
  importTotals.textContent = ''
  importPagination.hidden = true
  currentPage = 0
  setImportPhase('idle')
}

async function refreshImportList() {
  if (!importAvailable || closing || importPhase !== 'idle') return
  const version = ++listingVersion
  try {
    const result = await api.importList(importScope.value, currentPage)
    if (closing || version !== listingVersion) return
    if (!result.ok) throw new Error(result.code)
    const managedOption = importForm.elements.mode.querySelector('[value="managed"]')
    managedOption.disabled = !result.managedAvailable
    currentPage = result.page
    importPage.textContent = `第 ${currentPage + 1} 页`
    importPrev.disabled = currentPage === 0
    importNext.disabled = !result.hasNext
    importPagination.hidden = currentPage === 0 && !result.hasNext
    importTotals.textContent = `共 ${result.total} 项 · 待审 ${result.pending} 项`
    const rows = result.rows.map(row => {
      const item = document.createElement('li')
      const name = document.createElement('bdi')
      name.textContent = row.name
      item.append(name, ` · ${labels[row.classification]} · ${labels[row.mode]}`)
      if (row.token) {
        const actions = document.createElement('div')
        actions.className = 'actions'
        for (const classification of ['general', 'adult']) {
          const button = document.createElement('button')
          button.type = 'button'
          button.textContent = `确认${labels[classification]}`
          button.addEventListener('click', () => confirmReview(row.token, classification))
          actions.append(button)
        }
        item.append(actions)
      }
      return item
    })
    importRows.replaceChildren(...rows)
  } catch (failure) {
    if (!closing && version === listingVersion) {
      error.textContent = messages[failure.message] ?? messages.PRIVATE_STORAGE_ERROR
    }
  }
}

async function confirmReview(token, classification) {
  if (closing || busy || importPhase !== 'idle') return
  setImportPhase('review')
  error.textContent = ''
  try {
    const result = await api.importReview(token, classification)
    if (closing) return
    if (!result.ok) throw new Error(result.code)
    importResult.textContent = `已确认分级为${labels[classification]}。`
  } catch (failure) {
    if (!closing) error.textContent = messages[failure.message] ?? messages.PRIVATE_STORAGE_ERROR
  } finally {
    if (!closing) {
      setImportPhase('idle')
      refreshImportList()
      importScope.focus()
    }
  }
}

importScope.addEventListener('change', () => {
  currentPage = 0
  importRows.replaceChildren()
  refreshImportList()
})
importPrev.addEventListener('click', () => {
  currentPage -= 1
  refreshImportList()
})
importNext.addEventListener('click', () => {
  currentPage += 1
  refreshImportList()
})

function describeCounts(counts, title) {
  return `${title} ${counts.total} 项 · 新增 ${counts.added} · 待审 ${counts.pending} · 冲突 ${counts.conflict} · 跳过 ${counts.skipped} · 失败 ${counts.failed}`
}

importForm.addEventListener('submit', async event => {
  event.preventDefault()
  if (closing || busy || importPhase !== 'idle') return
  const { selection, mode, classification } = importForm.elements
  importResult.textContent = '正在选择和检查来源…'
  error.textContent = ''
  setImportPhase('preview')
  try {
    const result = await api.importPreview(selection.value, mode.value, classification.value)
    if (closing) return
    if (!result.ok) throw new Error(result.code)
    if (result.canceled) {
      importResult.textContent = '已取消导入。'
      return
    }
    importToken = result.token
    importResult.textContent = describeCounts(result.counts, '预计处理')
    setImportPhase('ready')
    importConfirm.focus()
  } catch (failure) {
    if (!closing) {
      importResult.textContent = ''
      error.textContent = messages[failure.message] ?? messages.PRIVATE_STORAGE_ERROR
    }
  } finally {
    if (!closing && importPhase === 'preview') setImportPhase('idle')
  }
})

importConfirm.addEventListener('click', async () => {
  if (closing || importPhase !== 'ready') return
  setImportPhase('commit')
  error.textContent = ''
  importResult.textContent = '正在写入私密库…'
  const token = importToken
  importToken = undefined
  try {
    const result = await api.importCommit(token)
    if (closing) return
    if (!result.ok) throw new Error(result.code)
    importResult.textContent = describeCounts(result.counts, '已处理')
  } catch (failure) {
    if (!closing) {
      importResult.textContent = ''
      error.textContent = messages[failure.message] ?? messages.PRIVATE_STORAGE_ERROR
    }
  } finally {
    if (!closing) {
      setImportPhase('idle')
      refreshImportList()
    }
  }
})

importCancel.addEventListener('click', async () => {
  if (closing || (importPhase !== 'ready' && importPhase !== 'preview')) return
  try {
    const result = await api.importCancel()
    if (closing) return
    if (!result.ok) throw new Error(result.code)
    importToken = undefined
    importResult.textContent = '已取消导入。'
    if (importPhase === 'ready') setImportPhase('idle')
  } catch (failure) {
    if (!closing) error.textContent = messages[failure.message] ?? messages.PRIVATE_STORAGE_ERROR
  }
})

const messages = {
  PRIVATE_UNAVAILABLE: '当前环境无法使用私密库。',
  PRIVATE_NOT_CONFIGURED: '请先启用私密库。',
  PRIVATE_ALREADY_CONFIGURED: '私密库已启用。请关闭此窗口后重新打开。',
  PRIVATE_CONFIRMATION_REQUIRED: '请先确认自己已成年。',
  PRIVATE_INVALID_INPUT: '请检查输入内容。导入预览过期时请重新选择来源。',
  PRIVATE_IMPORT_CANCELLED: '已取消导入。',
  PRIVATE_INVALID_CREDENTIALS: '口令或恢复码不正确。',
  PRIVATE_RETRY_LATER: '尝试次数过多，请稍后重试。',
  PRIVATE_BUSY: '操作正在进行，请稍后再试。',
  PRIVATE_LOCKED: '私密库已锁定。',
  PRIVATE_STORE_DAMAGED: '私密库无法验证。请保留现有文件。',
  PRIVATE_BACKUP_DAMAGED: '无法验证此备份。',
  PRIVATE_BACKUP_LOW_SPACE: '可用空间不足。',
  PRIVATE_BACKUP_UNSUPPORTED: '存在当前无法验证的备份内容。',
  PRIVATE_BACKUP_CONFLICT: '该名称已被使用，请选择其他名称。',
  PRIVATE_RESTORE_CONFLICT: '当前库或保留的回退副本与此操作冲突。',
  PRIVATE_RESTORE_INTERRUPTED: '恢复切换中断。请使用凭据回退。',
  PRIVATE_STORAGE_ERROR: '未能完成操作，请稍后重试。'
}

function clearFields() {
  for (const form of panel.querySelectorAll('form')) form.reset()
}

function showView(id, message = '') {
  window.privateCatalogView?.setUnlocked(id === 'unlocked', !['change', 'verify', 'private-backup'].includes(id))
  clearFields()
  if (id !== 'recovery-code') code.textContent = ''
  for (const section of sections) section.hidden = section.id !== id
  status.textContent = message
  error.textContent = ''
  const section = document.getElementById(id)
  const title = section?.querySelector('h2') ?? heading
  title.tabIndex = -1
  title.focus()
  if (id === 'unlocked') {
    backupUnlocked = true
    idleSelect.value = String(idleMinutes)
  }
  if (id === 'enable' || id === 'unlock') backupUnlocked = false
  backupOpen.hidden = !['', 'unlock', 'enable', 'unlocked'].includes(id) || !backupState?.available
    || (!backupUnlocked && backupState.conflict && !backupState.rollbackAvailable)
  if (id === 'unlocked' && importAvailable) refreshImportList()
  else clearImport()
}

function setBusy(value) {
  busy = value
  backupOpen.disabled = value || importPhase !== 'idle'
  for (const button of panel.querySelectorAll('section button')) button.disabled = value
  idleSelect.disabled = idleSave.disabled = value || importPhase !== 'idle'
  const catalogOpen = document.getElementById('private-catalog-open')
  if (catalogOpen) catalogOpen.disabled = value || importPhase !== 'idle'
}

async function initialize() {
  const result = await api.status()
  if (closing) return
  if (!result.ok) {
    error.textContent = messages[result.code] ?? messages.PRIVATE_STORAGE_ERROR
    return
  }
  importAvailable = result.importAvailable === true
  importPanel.hidden = !importAvailable
  document.documentElement.dataset.theme = result.theme
  document.documentElement.dataset.colorScheme = result.dark ? 'dark' : 'light'
  backupState = result.backup
  backupUnlocked = result.unlocked === true
  const notice = maintenanceMessages[result.maintenanceNotice] ?? messages[result.maintenanceNotice]
  if (backupState?.interrupted && backupState.available) {
    showView('', messages.PRIVATE_RESTORE_INTERRUPTED)
    if (notice) error.textContent = notice
    return
  }
  if (notice) {
    showView(result.configured ? 'unlock' : 'enable', notice)
    return
  }
  if (!result.available) {
    showView('', messages.PRIVATE_UNAVAILABLE)
    return
  }
  showView(result.unlocked ? 'unlocked' : result.configured ? 'unlock' : 'enable',
    result.retryAfterMs > 0 ? `请在 ${Math.ceil(result.retryAfterMs / 1000)} 秒后再试。` : '')
}

function updateBackupForm() {
  const fields = backupForm.elements
  for (const option of fields.operation.options) {
    option.disabled = option.value === 'create' ? !backupUnlocked || backupState.interrupted
      : option.value === 'rollback' ? !backupState.rollbackAvailable : backupState.interrupted
  }
  if (fields.operation.selectedOptions[0]?.disabled) {
    fields.operation.value = [...fields.operation.options].find(option => !option.disabled)?.value
  }
  const creating = fields.operation.value === 'create'
  const rollback = fields.operation.value === 'rollback'
  const restoring = !creating && !rollback && Boolean(backupPreview)
  const recovery = !creating && fields.credential.value === 'recoveryCode'
  const current = (rollback && backupState.conflict) || (restoring && backupPreview.conflict)
  const omissions = restoring && Boolean(backupPreview.omitted.media || backupPreview.omitted.attachments)
  for (const [key, visible, required] of [
    ['name', !rollback, !rollback],
    ['scope', creating, false],
    ['credential', !creating, false],
    ['password', !recovery, !recovery],
    ['recoveryCode', recovery, recovery],
    ['currentPassword', current, current],
    ['newPassword', restoring && recovery, restoring && recovery],
    ['acceptOmissions', creating || omissions, omissions],
    ['replace', restoring && current, restoring && current]
  ]) {
    const field = fields[key]
    field.closest('label').hidden = !visible
    field.disabled = !visible
    field.required = required
  }
  document.getElementById('private-backup-consent').textContent = creating ? '确认所选备份范围。'
    : rollback ? '确认验证凭据并切换至上一个库。'
      : restoring ? '确认预检结果并恢复此备份。' : '同意验证备份及显示预检摘要。'
  backupSubmit.textContent = creating ? '制备备份' : rollback ? '确认回退' : '预检备份'
  backupSubmit.hidden = restoring
  backupConfirm.hidden = !restoring
  backupConfirm.disabled = restoring && (!backupPreview.space.sufficient || backupPreview.rollbackAvailable)
}

backupOpen.addEventListener('click', () => {
  if (busy || closing || importPhase !== 'idle') return
  showView('private-backup')
  backupResult.textContent = ''
  backupPreview = undefined
  updateBackupForm()
})
document.getElementById('private-backup-back').addEventListener('click', () => {
  backupPreview = undefined
  initialize().catch(() => { if (!closing) error.textContent = messages.PRIVATE_STORAGE_ERROR })
})
backupForm.addEventListener('input', event => {
  if (!['operation', 'name', 'credential'].includes(event.target.name)) return
  backupPreview = undefined
  backupResult.textContent = ''
  for (const key of ['confirmed', 'replace', 'acceptOmissions']) backupForm.elements[key].checked = false
  updateBackupForm()
})
backupForm.addEventListener('submit', async event => {
  event.preventDefault()
  if (busy || closing) return
  const fields = backupForm.elements
  const method = fields.operation.value
  const previewing = method === 'restore' && !backupPreview
  const input = {
    name: fields.name.value, scope: fields.scope.value, confirmed: fields.confirmed.checked,
    token: backupPreview?.token,
    acceptOmissions: fields.acceptOmissions.checked, replace: fields.replace.checked
  }
  const secrets = ['password', 'recoveryCode', 'currentPassword', 'newPassword']
  for (const key of secrets) {
    if (!fields[key].disabled) input[key] = fields[key].value
    fields[key].value = ''
  }
  fields.confirmed.checked = false
  setBusy(true)
  error.textContent = ''
  backupResult.textContent = '正在处理…'
  try {
    const invoke = previewing ? api.backupPreview : {
      create: api.backupCreate, restore: api.backupRestore, rollback: api.backupRollback
    }[method]
    const pending = invoke(input)
    for (const key of secrets) delete input[key]
    const result = await pending
    if (closing) return
    if (!result.ok) throw new Error(result.code)
    if (previewing) {
      backupPreview = result
      backupResult.textContent = `备份 ${result.name} · ${backupScopes[result.scope]} · 纳入附件 ${result.included.attachments} 项、受管媒体 ${result.included.media} 项 · 遗漏附件 ${result.omitted.attachments} 项、受管媒体 ${result.omitted.media} 项。备份 ${result.bytes} 字节，所需 ${result.space.required} 字节，可用 ${result.space.available} 字节。 ${result.space.sufficient ? '空间充足。' : '空间不足。'} ${result.conflict ? '存在现有库。' : '没有现有库。'} ${result.rollbackAvailable ? '已有回退副本，暂停恢复。' : ''}`
    }
  } catch (failure) {
    if (!closing) {
      backupPreview = undefined
      backupResult.textContent = ''
      error.textContent = messages[failure.message] ?? messages.PRIVATE_STORAGE_ERROR
    }
  } finally {
    if (!closing) {
      setBusy(false)
      updateBackupForm()
    }
  }
})

function requestForm(form, submit, after) {
  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (busy || closing) return
    const values = form.elements
    const next = values.newPassword ?? values.password
    if (values.confirmation && next.value !== values.confirmation.value) {
      values.confirmation.value = ''
      values.confirmation.focus()
      error.textContent = '两次输入的口令不一致。'
      return
    }
    setBusy(true)
    error.textContent = ''
    status.textContent = '正在处理…'
    try {
      const pending = submit(values)
      clearFields()
      const result = await pending
      if (closing) return
      status.textContent = ''
      if (result.ok) after(result)
      else error.textContent = messages[result.code] ?? messages.PRIVATE_STORAGE_ERROR
    } catch {
      if (!closing) {
        status.textContent = ''
        error.textContent = messages.PRIVATE_STORAGE_ERROR
      }
    } finally {
      if (!closing) setBusy(false)
    }
  })
}

function lock() {
  if (closing) return
  closing = true
  idleMinutes = 5
  idleSelect.value = '5'
  status.textContent = error.textContent = ''
  window.privateCatalogView?.setUnlocked(false)
  clearFields()
  code.textContent = ''
  backupResult.textContent = ''
  backupPreview = undefined
  clearImport()
  panel.hidden = true
  api.lock().catch(() => {})
}

idleSave.addEventListener('click', async () => {
  if (closing || busy || importPhase !== 'idle') return
  const minutes = Number(idleSelect.value)
  const restoreFocus = document.activeElement === idleSave
  error.textContent = ''
  status.textContent = ''
  setBusy(true)
  try {
    const result = await api.setIdleMinutes(minutes)
    if (closing) return
    if (!result.ok) throw new Error()
    idleMinutes = minutes
    status.textContent = `已保存。空闲 ${minutes} 分钟后自动锁定。`
  } catch {
    if (!closing) {
      idleSelect.value = String(idleMinutes)
      error.textContent = `未能保存。仍将在空闲 ${idleMinutes} 分钟后自动锁定。`
    }
  } finally {
    if (!closing) {
      setBusy(false)
      if (restoreFocus) idleSave.focus()
    }
  }
})

document.getElementById('lock').addEventListener('click', lock)
document.getElementById('code-saved').addEventListener('click', () => showView('unlock'))
for (const button of panel.querySelectorAll('[data-view]')) {
  button.addEventListener('click', () => showView(button.dataset.view))
}

function formFor(id) {
  return document.querySelector(`#${id} form`)
}

requestForm(formFor('enable'),
  values => api.enable(values.adultConfirmed.checked, values.password.value),
  result => {
    code.textContent = result.recoveryCode
    if (backupState) backupState.conflict = true
    showView('recovery-code')
  })
requestForm(formFor('unlock'), values => api.unlock(values.password.value), result => {
  idleMinutes = result.idleMinutes ?? 5
  showView('unlocked')
  if (result.idleReadFailed) error.textContent = '未能读取锁定时间。为保护隐私，本次将在空闲 1 分钟后锁定。'
})
requestForm(formFor('recover'),
  values => api.recover(values.recoveryCode.value, values.newPassword.value),
  () => showView('unlock', '口令已重设。请使用新口令解锁。'))
requestForm(formFor('change'),
  values => api.changePassword(values.password.value, values.newPassword.value),
  () => {})
requestForm(formFor('verify'),
  values => api.verifyRecovery(values.recoveryCode.value),
  () => showView('unlocked', '恢复码验证成功。'))

for (const eventType of ['copy', 'cut', 'paste', 'dragstart', 'drop', 'contextmenu']) {
  document.addEventListener(eventType, event => event.preventDefault(), true)
}

for (const eventType of ['keydown', 'pointerdown', 'input', 'focusin', 'wheel']) {
  document.addEventListener(eventType, event => {
    if (!event.isTrusted || closing || performance.now() - lastActivity < 1000) return
    lastActivity = performance.now()
    api.activity().catch(() => {})
  }, true)
}

initialize().catch(() => {
  if (!closing) error.textContent = messages.PRIVATE_STORAGE_ERROR
})
