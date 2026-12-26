'use strict'

window.privateCatalogView = (() => {
  const byId = suffix => document.getElementById('private-catalog-' + suffix)
  const panel = document.getElementById('private-catalog')
  const library = document.getElementById('unlocked')
  const search = byId('search')
  const chosen = new Map()
  const names = new Map()
  const visibleChecks = new Map()
  const lists = {
    availability: { available: '可用', missing: '缺失', offline: '离线', unavailable: '不可用', unchecked: '未检查' },
    resourceTypes: { singleImage: '单图', video: '视频', audio: '音频', novel: '小说', manga: '漫画', software: '软件', other: '其他' },
    relations: { work: '作品', episode: '分集', version: '版本', soundtrack: '原声', game: '游戏', dlc: '扩展内容', guide: '攻略', screenshot: '截图' },
    lockFields: { name: '名称', author: '作者', authors: '作者列表', series: '系列', seriesName: '系列名称', format: '格式', source: '来源', sourceName: '来源名称', description: '描述', summary: '摘要', tags: '标签', title: '标题', artist: '艺术家', developer: '开发者', developers: '开发者列表' },
  }
  const listFields = { includeTags: '包含标签', excludeTags: '排除标签', authors: '作者', series: '系列', formats: '格式', sources: '来源' }
  let unlocked = false
  let view = 0
  let queryVersion = 0
  let session
  let filters = {}
  let page = 1
  let revealed = false
  let incognitoEnabled = false
  let candidateRefs
  let mutating = false

  function node(tag, content) {
    const result = document.createElement(tag)
    if (content !== undefined) result.textContent = content
    return result
  }

  function button(label, click) {
    const result = node('button', label)
    result.type = 'button'
    result.addEventListener('click', click)
    return result
  }

  function options(labels, all) {
    const select = node('select')
    const entries = all ? [['', '全部'], ...Object.entries(labels)] : Object.entries(labels)
    for (const [value, label] of entries) {
      const option = node('option', label)
      option.value = value
      select.append(option)
    }
    return select
  }

  function addField(name, caption, type, labels) {
    const label = node('label', caption)
    const input = labels ? options(labels, true) : node('input')
    input.name = name
    if (!labels) input.type = type
    if (type === 'text') input.maxLength = 160
    if (type === 'number') {
      input.min = '0'
      input.max = '100'
    }
    if (type === 'checkbox') label.className = 'check'
    label.append(input)
    byId('filters').append(label)
  }

  for (const [field, caption] of Object.entries(listFields)) addField(field, caption, 'text')
  addField('dateFrom', '开始日期', 'date')
  addField('dateTo', '结束日期', 'date')
  addField('progressMin', '最低进度（%）', 'number')
  addField('progressMax', '最高进度（%）', 'number')
  addField('availability', '可用性', '', lists.availability)
  addField('resourceTypes', '资源类型', '', lists.resourceTypes)
  addField('favorite', '仅收藏', 'checkbox')

  const key = ref => JSON.stringify([ref.resourceType, ref.resourceId])
  const split = value => value.split(/[,，]/).map(part => part.trim()).filter(Boolean)
  const open = () => unlocked && !panel.hidden
  const resultMessage = message => { byId('status').textContent = message }
  const validRef = ref => ref?.libraryId === session?.libraryId &&
    typeof ref?.resourceId === 'string' && typeof ref?.resourceType === 'string'
  const displayName = ref => validRef(ref) ? chosen.get(key(ref))?.name ?? names.get(key(ref)) ?? '未显示的资源' : '不可用资源'

  function clear() {
    view++
    queryVersion++
    panel.hidden = true
    delete document.getElementById('panel').dataset.catalog
    for (const id of ['results', 'saved', 'edit', 'discovery', 'report', 'monitors', 'selected', 'count', 'page', 'status']) byId(id).replaceChildren()
    for (const form of panel.querySelectorAll('form')) form.reset()
    for (const details of panel.querySelectorAll('details')) details.open = details.contains(byId('edit'))
    for (const id of ['prev', 'next']) byId(id).disabled = true
    byId('tags').hidden = true
    byId('compare').hidden = true
    chosen.clear()
    names.clear()
    visibleChecks.clear()
    filters = {}
    candidateRefs = undefined
    page = 1
    revealed = false
    mutating = false
    updateReveal()
  }

  function close() {
    clear()
    if (unlocked) {
      library.hidden = false
      byId('open').focus()
    }
  }

  function setUnlocked(value, resetSession = !value) {
    unlocked = value
    clear()
    byId('open').hidden = true
    byId('scope').hidden = true
    if (resetSession && !value) {
      session = undefined
      updateIncognito(false)
    }
    if (!value) return
    const current = view
    window.privateLibrary.status().then(result => {
      if (view !== current || !unlocked || result?.catalogAvailable !== true) return
      byId('open').hidden = false
      byId('scope').hidden = false
    }).catch(() => {})
  }

  async function request(action, data = {}, quiet = false) {
    if (!open() || !session) return
    const current = view
    let result
    try {
      result = await window.privateLibrary.catalogTools({ ...session, action, ...data })
    } catch {
      result = { ok: false }
    }
    if (view !== current || !open()) return
    if (result?.ok) return result
    if (['CATALOG_SESSION_ENDED', 'PRIVATE_LOCKED', 'PROFILE_CHANGED'].includes(result?.code)) {
      session = undefined
      close()
      byId('open').hidden = true
      byId('scope').hidden = true
      return
    }
    if (!quiet) resultMessage(result?.code === 'FIELD_LOCKED' ? '所选条目的标签字段已锁定。' : '操作未完成，请检查选项后重试。')
  }

  function readFilters() {
    const data = {}
    for (const input of search.elements) {
      if (!input.name) continue
      const value = input.value.trim()
      if (input.type === 'checkbox') {
        if (input.checked) data[input.name] = true
      } else if (value) {
        if (input.name in listFields || input.tagName === 'SELECT') data[input.name] = split(value)
        else data[input.name] = input.type === 'number' ? Number(value) : value
      }
    }
    return data
  }

  function applyFilters(data) {
    search.reset()
    for (const [name, value] of Object.entries(data ?? {})) {
      const control = search.elements.namedItem(name)
      if (control instanceof HTMLInputElement || control instanceof HTMLSelectElement) {
        if (control.type === 'checkbox') control.checked = value === true
        else if (control.type === 'number') control.value = Number(value)
        else control.value = Array.isArray(value) ? value.join(', ') : value
      }
    }
  }

  function updateReveal() {
    const reveal = byId('reveal')
    panel.classList.toggle('catalog-revealed', revealed)
    reveal.setAttribute('aria-pressed', String(revealed))
    reveal.textContent = revealed ? '模糊封面' : '显示清晰封面'
  }

  async function fillCovers(cards, version) {
    for (const { image, ref } of cards) {
      if (version !== queryVersion || !open()) return
      const result = await request('cover', { ref }, true)
      if (version !== queryVersion || !open()) return
      if (typeof result?.cover === 'string' && result.cover.length <= 180000 &&
          /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(result.cover)) {
        image.src = result.cover
        image.hidden = false
      }
    }
  }

  function toggleSelection(item, checked) {
    if (checked && chosen.size >= 40) {
      resultMessage('每次最多选择 40 项。')
      return false
    }
    if (checked) chosen.set(key(item.ref), item)
    else chosen.delete(key(item.ref))
    candidateRefs = undefined
    byId('compare').hidden = true
    renderSelected()
    return true
  }

  function renderItem(item) {
    names.set(key(item.ref), item.name)
    if (chosen.has(key(item.ref))) chosen.set(key(item.ref), item)
    const row = node('li')
    const image = node('img')
    image.hidden = true
    image.alt = ''
    const label = node('label')
    const check = node('input')
    check.type = 'checkbox'
    check.checked = chosen.has(key(item.ref))
    visibleChecks.set(key(item.ref), check)
    check.addEventListener('change', () => {
      if (!toggleSelection(item, check.checked)) check.checked = false
    })
    const text = node('span')
    text.append(node('strong', item.name))
    const metadata = [item.favorite ? '已收藏' : '', ...item.tags, ...item.authors, item.series, lists.availability[item.availability]]
      .filter(part => typeof part === 'string' && part)
    if (metadata.length) text.append(node('small', metadata.join(' · ')))
    label.append(check, text)
    row.append(image, label)
    byId('results').append(row)
    return { image, ref: item.ref }
  }

  async function query(nextPage = 1, nextFilters = filters) {
    const version = ++queryVersion
    resultMessage('正在检索…')
    const result = await request('query', { filters: nextFilters, page: nextPage, pageSize: 12 })
    if (!result || version !== queryVersion) return
    page = result.page
    filters = nextFilters
    const pages = Math.max(1, Math.ceil(result.total / result.pageSize))
    byId('count').textContent = '共 ' + result.total + ' 项'
    byId('page').textContent = '第 ' + page + ' / ' + pages + ' 页'
    byId('prev').disabled = page <= 1
    byId('next').disabled = page >= pages
    byId('results').replaceChildren()
    visibleChecks.clear()
    names.clear()
    const cards = (result.items ?? []).filter(item => validRef(item.ref)).map(renderItem)
    if (!cards.length) byId('results').append(node('li', '没有匹配的已分级资源。'))
    resultMessage('')
    renderSelected()
    void fillCovers(cards, version)
  }

  async function loadSaved() {
    const result = await request('savedFilters')
    if (!result) return
    byId('saved').replaceChildren()
    for (const item of result.items ?? []) {
      const row = node('li')
      row.append(button(item.name, () => {
        applyFilters(item.filters)
        void query(1, item.filters)
      }), button('删除筛选', async () => {
        if (!window.confirm('删除此保存的筛选？')) return
        if (await request('deleteFilter', { filterId: item.id })) await loadSaved()
      }))
      byId('saved').append(row)
    }
    if (!byId('saved').children.length) byId('saved').append(node('li', '暂无保存的筛选。'))
  }

  async function edit(action, data) {
    if (mutating) return
    mutating = true
    const current = view
    try {
      const result = await request(action, data)
      if (result) {
        const item = data.ref && chosen.get(key(data.ref))
        if (item && action === 'favorite') item.favorite = result.favorite
        if (item && action === 'setLock') item.lockedFields = result.lockedFields
        await query(page)
        if (view === current) resultMessage('更改已保存。')
      }
    } finally {
      if (view === current) mutating = false
    }
  }

  function relationControls(ref, target) {
    const select = options(lists.relations)
    select.setAttribute('aria-label', '关系类型')
    const box = node('div')
    box.className = 'catalog-buttons'
    box.append(select, button('建立关系', async () => {
      if (window.confirm('为选中的两个资源建立所选关系？')) {
        if (await request('link', { ref, target, kind: select.value })) resultMessage('关系已保存。')
      }
    }))
    return box
  }

  async function showRelations(ref, list) {
    const result = await request('relations', { ref })
    if (!result || !list.isConnected) return
    list.replaceChildren()
    for (const item of result.items ?? []) {
      if (!validRef(item.ref)) continue
      const row = node('li', (lists.relations[item.kind] ?? '关联') + ' · ' + item.name + ' ')
      row.append(button('解除关系', async () => {
        if (!window.confirm('解除这条关系？')) return
        const inbound = item.direction === 'incoming'
        if (await request('unlink', { ref: inbound ? item.ref : ref, target: inbound ? ref : item.ref, kind: item.kind })) {
          await showRelations(ref, list)
        }
      }))
      list.append(row)
    }
    if (!list.children.length) list.append(node('li', '暂无关联资源。'))
  }

  function renderSelected() {
    const selected = [...chosen.values()]
    byId('selected').textContent = '已选 ' + selected.length + ' 项'
    byId('tags').hidden = !selected.length
    const editor = byId('edit')
    const focused = editor.contains(document.activeElement)
    editor.replaceChildren()
    for (const item of selected) {
      const entry = node('div')
      entry.className = 'catalog-selected-item'
      entry.append(node('strong', item.name), button('取消选择', () => {
        chosen.delete(key(item.ref))
        candidateRefs = undefined
        byId('compare').hidden = true
        const check = visibleChecks.get(key(item.ref))
        if (check) check.checked = false
        renderSelected()
      }))
      editor.append(entry)
    }
    if (focused) {
      editor.tabIndex = -1
      editor.focus()
    }
    if (selected.length === 2) editor.append(relationControls(selected[0].ref, selected[1].ref))
    if (selected.length !== 1) return
    const { ref, favorite, lockedFields } = selected[0]
    const fields = options(lists.lockFields)
    fields.setAttribute('aria-label', '锁定字段')
    const lockField = button('', () => void edit('setLock', { ref, field: fields.value, locked: !lockedFields.includes(fields.value) }))
    function updateField() {
      lockField.textContent = lockedFields.includes(fields.value) ? '解锁该字段' : '锁定该字段'
    }
    fields.addEventListener('change', updateField)
    updateField()
    const relations = node('ul')
    const controls = node('div')
    controls.className = 'catalog-buttons'
    controls.append(button(favorite ? '取消收藏' : '收藏', () => void edit('favorite', { ref, favorite: !favorite })),
      fields, lockField, button('查看关系', () => void showRelations(ref, relations)))
    editor.append(controls, relations, progressForm(ref))
  }

  function progressForm(ref, currentPosition) {
    const form = node('form')
    form.className = 'catalog-progress'
    form.autocomplete = 'off'
    const label = node('label', '手动记录已浏览进度（%）')
    const input = node('input')
    input.type = 'number'
    input.min = '0'
    input.max = '100'
    input.required = true
    if (Number.isInteger(currentPosition)) input.value = String(currentPosition)
    label.append(input)
    const note = node('p', incognitoEnabled ? '无痕模式已开启，进度不会保存。' : '')
    const submit = node('button', '保存进度')
    submit.type = 'submit'
    submit.disabled = incognitoEnabled
    form.append(label, submit, note)
    form.addEventListener('submit', async event => {
      event.preventDefault()
      if (!event.isTrusted || incognitoEnabled || !form.reportValidity()) return
      const result = await request('recordProgress', { ref, position: input.valueAsNumber, duration: 100 })
      if (result) resultMessage(result.recorded ? '进度已保存。' : '无痕模式下未保存进度。')
    })
    return form
  }

  function updateIncognito(enabled) {
    incognitoEnabled = enabled
    byId('incognito').setAttribute('aria-pressed', String(enabled))
    byId('incognito').textContent = enabled ? '关闭无痕' : '开启无痕'
    for (const form of panel.querySelectorAll('.catalog-progress')) {
      form.querySelector('button').disabled = enabled
      form.querySelector('p').textContent = enabled ? '无痕模式已开启，进度不会保存。' : ''
    }
  }

  async function discover(action) {
    const selected = [...chosen.values()]
    const ref = selected.length === 1 ? selected[0].ref : undefined
    const result = await request(action, action === 'suggestions' && ref ? { ref, limit: 10 } : { limit: 10 })
    if (!result) return
    const list = byId('discovery')
    list.replaceChildren()
    for (const item of result.items ?? []) {
      if (!validRef(item.ref)) continue
      const row = node('li', item.name)
      if (action === 'continue') {
        row.append(node('small', '上次进度 ' + item.position + (item.duration ? ' / ' + item.duration : '')))
        const caption = node('summary', '定位并更新这条记录')
        const details = node('details')
        const position = item.duration > 0 ? Math.round(100 * item.position / item.duration) : undefined
        details.append(caption, progressForm(item.ref, position))
        row.append(details)
      } else {
        const details = (item.reasons ?? []).map(reason => reason.detail).filter(detail => typeof detail === 'string')
        if (details.length) row.append(node('small', details.join(' · ')))
        for (const [value, label] of [['more', '感兴趣'], ['less', '减少此类'], ['reset', '重置反馈']]) {
          row.append(button(label, async () => {
            if (await request('feedback', { ref: item.ref, value })) resultMessage('反馈已保存。')
          }))
        }
      }
      list.append(row)
    }
    if (!list.children.length) list.append(node('li', action === 'continue' ? '暂无可继续浏览的记录。' : '暂无推荐。'))
  }

  const refs = () => [...chosen.values()].map(item => item.ref)
  const statuses = { ...lists.availability, complete: '检查完成', canceled: '已取消', cancelled: '已取消', declined: '已跳过内容比对',
    watching: '监视中', stopped: '已停止', scanning: '扫描中', candidate: '重复候选', 'matching-content': '内容一致',
    recovering: '等待恢复', error: '遇到错误', degraded: '监视受限', idle: '空闲' }

  async function check(action, confirmContent = false) {
    const targets = confirmContent ? candidateRefs : refs()
    if (!targets?.length) return resultMessage('请先选择资源。')
    const result = await request(action, { refs: targets, ...(confirmContent ? { confirmContent: true } : {}) })
    if (!result) return
    const report = byId('report')
    report.replaceChildren(node('p', statuses[result.status] ?? '检查已返回。'))
    const rows = node('ul')
    if (action === 'health') {
      for (const item of result.items ?? []) rows.append(node('li', displayName(item) + ' · ' + (statuses[item.status] ?? '未知')))
    } else {
      const groups = result.groups ?? []
      for (const group of groups) {
        rows.append(node('li', (statuses[group.status] ?? '重复项') + ' · ' + group.items.map(displayName).join('、')))
      }
      if (!groups.length) rows.append(node('li', '没有发现重复组。'))
      const unchanged = JSON.stringify(targets) === JSON.stringify(refs())
      candidateRefs = !confirmContent && unchanged && groups.length ? targets : undefined
      byId('compare').hidden = !candidateRefs
    }
    report.append(rows)
  }

  async function monitors() {
    const result = await request('monitorStatus')
    if (!result) return
    const list = byId('monitors')
    list.replaceChildren()
    for (const [index, monitor] of (result.monitors ?? []).entries()) {
      const row = node('li', '目录 ' + (index + 1) + ' · ' + (statuses[monitor.status] ?? '状态未知') +
        ' · 已索引 ' + (monitor.counts?.files ?? 0) + ' 项')
      for (const [action, label] of [['rescan', '重新扫描'], ['monitorStop', '停止监视']]) {
        row.append(button(label, async () => {
          if (await request(action, { monitorId: monitor.monitorId })) await monitors()
        }))
      }
      list.append(row)
    }
    if (!list.children.length) list.append(node('li', '暂无监视目录。'))
  }

  byId('open').addEventListener('click', async () => {
    if (!unlocked || open()) return
    library.hidden = true
    panel.hidden = false
    document.getElementById('panel').dataset.catalog = 'open'
    byId('title').focus()
    const current = view
    if (!session) {
      const result = await window.privateLibrary.catalogTools({ action: 'session' }).catch(() => undefined)
      if (view !== current || !open()) return
      if (!result?.ok || result.scope !== 'private' || !result.sessionId || !result.libraryId) {
        resultMessage('当前私密库的整理工具不可用。')
        return
      }
      session = { sessionId: result.sessionId, libraryId: result.libraryId }
    }
    const incognito = await request('incognito', {}, true)
    if (incognito) updateIncognito(incognito.enabled === true)
    if (!open() || view !== current) return
    await query()
    if (view === current) await loadSaved()
  })
  byId('close').addEventListener('click', close)
  window.addEventListener('pagehide', () => setUnlocked(false))
  byId('reveal').addEventListener('click', () => {
    revealed = !revealed
    updateReveal()
  })
  byId('prev').addEventListener('click', () => void query(page - 1))
  byId('next').addEventListener('click', () => void query(page + 1))
  search.addEventListener('submit', event => {
    event.preventDefault()
    const data = readFilters()
    if ((data.dateFrom && data.dateTo && data.dateFrom > data.dateTo) ||
        (data.progressMin !== undefined && data.progressMax !== undefined && data.progressMin > data.progressMax)) {
      resultMessage('筛选起点必须早于或等于终点。')
      return
    }
    void query(1, data)
  })

  byId('save').addEventListener('submit', async event => {
    event.preventDefault()
    const form = event.currentTarget
    const name = form.elements.name.value.trim()
    if (name && await request('saveFilter', { name, filters })) {
      form.reset()
      await loadSaved()
    }
  })
  byId('tags').addEventListener('submit', event => {
    event.preventDefault()
    const form = event.currentTarget
    const addTags = split(form.elements.addTags.value)
    const removeTags = split(form.elements.removeTags.value)
    if (!addTags.length && !removeTags.length) return resultMessage('请填写要改动的标签。')
    if (window.confirm('更新已选 ' + chosen.size + ' 项的标签？')) {
      void edit('batchTags', { refs: refs(), addTags, removeTags })
    }
  })
  byId('incognito').addEventListener('click', async () => {
    const enabled = byId('incognito').getAttribute('aria-pressed') !== 'true'
    const result = await request('incognito', { enabled })
    if (result) updateIncognito(result.enabled === true)
  })
  byId('continue').addEventListener('click', () => void discover('continue'))
  byId('suggestions').addEventListener('click', () => void discover('suggestions'))
  byId('statistics').addEventListener('click', async () => {
    const result = await request('statistics', { filters })
    if (!result) return
    const text = ['共 ' + result.total + ' 项 · 收藏 ' + result.favorites + ' 项']
    for (const [records, labels] of [[result.byType, lists.resourceTypes], [result.byAvailability, lists.availability]]) {
      for (const [key, count] of Object.entries(records ?? {})) text.push((labels[key] ?? '其他') + ' ' + count + ' 项')
    }
    byId('report').replaceChildren(node('p', text.join(' · ')))
  })
  byId('health').addEventListener('click', () => void check('health'))
  byId('duplicates').addEventListener('click', () => void check('duplicates'))
  byId('compare').addEventListener('click', () => void check('duplicates', true))
  byId('cancel').addEventListener('click', async () => {
    if (await request('cancelScan')) resultMessage('取消请求已发出。')
  })
  byId('monitor-start').addEventListener('click', async () => {
    if (await request('monitorStart')) await monitors()
  })
  byId('monitor-status').addEventListener('click', () => void monitors())

  return { setUnlocked }
})()
