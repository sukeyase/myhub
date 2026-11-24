/**
 * Global Search Service (Phase 17 Round 2 v3)
 */
const crypto = require('crypto')
const { SYSTEM_CATEGORY_IDS, validateCategoryId } = require('../database/category-ids')
const { canonicalResourceIdentity, identityToTableName } = require('../database/resource-identity')
const { RESOURCE_TABLES } = require('../database/resource-table-map')
const { canonicalizeTag } = require('../utils/tag-normalization')
const { resolveTagEntriesBatch } = require('../utils/tag-batch-resolver')

const ALLOWED_PAGE_IDS = new Set(SYSTEM_CATEGORY_IDS)
const IDENTITY_TO_DEFAULT_PAGE_ID = Object.freeze({games:'games',software:'software',manga:'images',singleImage:'single-image',video:'videos',videoFolder:'anime-series',novel:'novels',website:'websites',audio:'audio',audioFolder:'audio',other:'other'})
const ALLOWED_SORTS = ['relevance','recentlyAdded','updatedAt','name','favorite']
const ALLOWED_AVAIL = ['any','available','missing','drive-offline','unknown']
const MAX_TAGS=10; const MAX_KW=128; const MAX_PG=100; const DEF_PG=50; const MAX_FACET=200; const MAX_DEPTH=64
const SEARCH_INDEX_STATE_TABLE='search_index_state'
const TAG_INDEX_REVISION_KEY='tag_index_revision'
const SCOPED_SQL_CHUNK=200

// ===== Input validation =====
function vtags(raw) {
  if (raw===undefined||raw===null) return {tags:[],ok:true}
  if (!Array.isArray(raw)) return {ok:false,code:'INVALID_INPUT'}
  if (raw.length>MAX_TAGS) return {ok:false,code:'INVALID_INPUT'}
  const tags=[]; const w=[]
  for(const t of raw){if(typeof t!=='string'){w.push('non_string_tag_skipped');continue}const c=canonicalizeTag(t);if(c)tags.push(c.tagCanonical);else w.push('invalid_tag_skipped')}
  return {tags,ok:true,warnings:w}
}

function normalizeQuery(raw) {
  if(!raw||typeof raw!=='object')raw={}
  function fail(m){return{ok:false,code:'INVALID_INPUT',msg:m}}
  const w=[]

  const inc=vtags(raw.includeTags);if(!inc.ok)return fail('includeTags must be array');w.push(...(inc.warnings||[]))
  const anyT=vtags(raw.anyTags);if(!anyT.ok)return fail('anyTags must be array');w.push(...(anyT.warnings||[]))
  const exc=vtags(raw.excludeTags);if(!exc.ok)return fail('excludeTags must be array');w.push(...(exc.warnings||[]))

  if(raw.keyword!==undefined&&raw.keyword!==null){if(typeof raw.keyword!=='string')return fail('keyword must be string');const kt=raw.keyword.trim();if(kt.length===0||kt.length>MAX_KW)return fail('keyword 1-128');raw.keyword=kt}
  if(raw.categoryIds!==undefined&&!Array.isArray(raw.categoryIds))return fail('categoryIds must be array')
  if(raw.resourceTypes!==undefined){const rt=raw.resourceTypes;if(!Array.isArray(rt))return fail('resourceTypes must be array');for(const i of rt){if(typeof i!=='string'||i.length===0||!canonicalResourceIdentity(i))return fail(`unknown resourceType: ${i}`)}}
  if(raw.favorite!==undefined&&typeof raw.favorite!=='boolean')return fail('favorite must be boolean')
  if(raw.sort!==undefined&&!ALLOWED_SORTS.includes(raw.sort))return fail('invalid sort')
  if(raw.availability!==undefined&&!ALLOWED_AVAIL.includes(raw.availability))return fail('invalid availability')
  if(raw.pageSize!==undefined){const ps=raw.pageSize;if(typeof ps!=='number'||!Number.isInteger(ps)||ps<1||ps>MAX_PG)return fail('pageSize 1-100')}
  for(const dk of['createdAtFrom','createdAtTo','updatedAtFrom','updatedAtTo']){if(raw[dk]!==undefined&&(typeof raw[dk]!=='string'||isNaN(Date.parse(raw[dk]))))return fail(`invalid ${dk}`)}

  const q={
    _includeCanonical:inc.tags,_anyCanonical:anyT.tags,_excludeCanonical:exc.tags,
    _keywordLower:raw.keyword?raw.keyword.toLowerCase():null,
    categoryIds:Array.isArray(raw.categoryIds)?raw.categoryIds:[],
    resourceTypes:Array.isArray(raw.resourceTypes)?[...new Set(raw.resourceTypes.map(t=>canonicalResourceIdentity(t)).filter(Boolean))]:[],
    favorite:raw.favorite===true,
    sort:ALLOWED_SORTS.includes(raw.sort)?raw.sort:'relevance',
    availability:ALLOWED_AVAIL.includes(raw.availability)?raw.availability:'any',
    pageSize:(typeof raw.pageSize==='number'&&raw.pageSize>=1&&raw.pageSize<=MAX_PG)?raw.pageSize:DEF_PG,
  }
  if(raw.createdAtFrom)q.createdAtFrom=raw.createdAtFrom; if(raw.createdAtTo)q.createdAtTo=raw.createdAtTo
  if(raw.updatedAtFrom)q.updatedAtFrom=raw.updatedAtFrom; if(raw.updatedAtTo)q.updatedAtTo=raw.updatedAtTo
  q._queryHash=crypto.createHash('sha256').update(JSON.stringify({
    ic:q._includeCanonical.slice().sort(),ac:q._anyCanonical.slice().sort(),ec:q._excludeCanonical.slice().sort(),
    kw:q._keywordLower,ci:q.categoryIds.slice().sort(),rt:q.resourceTypes.slice().sort(),
    fv:q.favorite,av:q.availability,cf:q.createdAtFrom||null,ct:q.createdAtTo||null,uf:q.updatedAtFrom||null,ut:q.updatedAtTo||null,
    s:q.sort,ps:q.pageSize,
  })).digest('hex').substring(0,16)
  return{ok:true,query:q,warnings:w}
}

// ===== Cursor =====
function validateCursor(raw,sort,qh){if(typeof raw!=='string'||raw.length===0)return null;let p;try{p=JSON.parse(Buffer.from(raw,'base64url').toString('utf8'))}catch{return{invalid:true,code:'INVALID_CURSOR'}};if(!p||p.v!==1||p.sort!==sort||p.queryHash!==qh)return{invalid:true,code:'INVALID_CURSOR'};if(typeof p.lastSortValue!=='string'||typeof p.lastEntityKey!=='string')return{invalid:true,code:'INVALID_CURSOR'};return p}
function encodeCursor(sort,qh,lsv,lek){return Buffer.from(JSON.stringify({v:1,sort,queryHash:qh,lastSortValue:lsv,lastEntityKey:lek}),'utf8').toString('base64url')}

// ===== Helpers =====
function tableExists(db,n){return!!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(n)}
function safeParse(s){try{const p=JSON.parse(s);if(p&&typeof p==='object'&&!Array.isArray(p))return p}catch{}return null}
function eKey(k,a,b){return`${k}::${a}::${b}`}
function tagIndexExists(db){return tableExists(db,'resource_tags')}
function categoryIdKind(id){if(!validateCategoryId(id))return null;return ALLOWED_PAGE_IDS.has(id)?'system':'custom'}

function scopedTagQueryEnabled(q){return!q._keywordLower&&q.categoryIds.length>0&&(q._includeCanonical.length>0||q._anyCanonical.length>0)}

function hasColumns(db,table,required){
  const columns=new Set(db.prepare(`PRAGMA table_info("${table}")`).all().map((row)=>row.name))
  return required.every((column)=>columns.has(column))
}

function validateScopedCategories(db,categoryIds){
  if(!tableExists(db,'categories'))return{ok:false,code:'DATABASE_ERROR'}
  const categories=[];const seen=new Set()
  for(const id of categoryIds){
    const kind=categoryIdKind(id)
    if(!kind)return{ok:false,code:'INVALID_INPUT'}
    if(seen.has(id))continue
    seen.add(id)
    const isSystem=kind==='system';const isCustom=kind==='custom'
    const row=db.prepare('SELECT id,kind FROM categories WHERE id=?').get(id)
    if(!row)return{ok:false,code:'CATEGORY_NOT_FOUND'}
    if(row.kind!==kind)return{ok:false,code:'DATABASE_ERROR'}
    const pageTable=isSystem?id.replace(/-/g,'_')+'_page':null
    if(isSystem&&!tableExists(db,pageTable))return{ok:false,code:'DATABASE_ERROR'}
    if(isCustom&&!tableExists(db,'category_members'))return{ok:false,code:'DATABASE_ERROR'}
    categories.push({id,kind,pageTable})
  }
  return{ok:true,categories}
}

function scopedTagIndexReady(db){
  if(!tableExists(db,'resource_tags')||!tableExists(db,SEARCH_INDEX_STATE_TABLE))return false
  if(!hasColumns(db,'resource_tags',['entityKind','resourceType','resourceId','tagCanonical','tagDisplay'])||
     !hasColumns(db,SEARCH_INDEX_STATE_TABLE,['key','value']))return false
  const hasIndex=db.prepare("SELECT 1 AS present FROM sqlite_master WHERE type='index' AND name=?")
  if(!hasIndex.get('idx_resource_tags_canonical')||!hasIndex.get('idx_resource_tags_entity'))return false
  const row=db.prepare(`SELECT value FROM ${SEARCH_INDEX_STATE_TABLE} WHERE key=?`).get(TAG_INDEX_REVISION_KEY)
  return!!row&&typeof row.value==='string'&&row.value.trim().length>0
}

function chunks(values,size=SCOPED_SQL_CHUNK){const out=[];for(let i=0;i<values.length;i+=size)out.push(values.slice(i,i+size));return out}

function trustedResourceTable(identity){
  const table=identityToTableName(identity)
  return table&&RESOURCE_TABLES.has(table)?table:null
}

function addScopedIdentity(target,identity,id){
  if(!target.has(identity))target.set(identity,new Set())
  target.get(identity).add(id)
}

function newScopedCandidates(){return{resources:new Map(),folders:new Map(),groupIds:new Set()}}

function scopedTypeAllowed(identity,q){return q.resourceTypes.length===0||q.resourceTypes.includes(identity)}

function scopedSystemTypeAllowed(identity,categoryId){
  return Object.prototype.hasOwnProperty.call(IDENTITY_TO_DEFAULT_PAGE_ID,identity)&&IDENTITY_TO_DEFAULT_PAGE_ID[identity]===categoryId
}

function selectScopedRows(db,category,tagCanonicals,q,candidates){
  const hasPositive=tagCanonicals.length>0
  let resourceRows
  if(category.kind==='system'){
    if(hasPositive){
      const inTags=tagCanonicals.map(()=>'?').join(',')
      resourceRows=db.prepare(`
        SELECT DISTINCT page.resourceType AS scopeResourceType,page.resourceId AS scopeResourceId,tags.resourceType AS indexedResourceType
        FROM resource_tags AS tags INDEXED BY idx_resource_tags_canonical
        INNER JOIN "${category.pageTable}" AS page ON page.resourceId=tags.resourceId
        WHERE tags.entityKind='resource' AND tags.tagCanonical IN (${inTags})
      `).all(...tagCanonicals)
    }else{
      resourceRows=db.prepare(`SELECT resourceType AS scopeResourceType,resourceId AS scopeResourceId FROM "${category.pageTable}"`).all()
    }
  }else if(hasPositive){
    const inTags=tagCanonicals.map(()=>'?').join(',')
    resourceRows=db.prepare(`
      SELECT DISTINCT member.resourceType AS scopeResourceType,member.resourceId AS scopeResourceId,tags.resourceType AS indexedResourceType
      FROM resource_tags AS tags INDEXED BY idx_resource_tags_canonical
      INNER JOIN category_members AS member ON member.resourceId=tags.resourceId
      WHERE member.categoryId=? AND tags.entityKind='resource' AND tags.tagCanonical IN (${inTags})
    `).all(category.id,...tagCanonicals)
  }else{
    resourceRows=db.prepare('SELECT resourceType AS scopeResourceType,resourceId AS scopeResourceId FROM category_members WHERE categoryId=?').all(category.id)
  }

  for(const row of resourceRows){
    const identity=canonicalResourceIdentity(row.scopeResourceType)
    if(!identity||!trustedResourceTable(identity)||typeof row.scopeResourceId!=='string'||row.scopeResourceId.length===0)continue
    if(!scopedTypeAllowed(identity,q))continue
    if(category.kind==='system'&&!scopedSystemTypeAllowed(identity,category.id))continue
    if(hasPositive&&row.indexedResourceType!==identity)continue
    addScopedIdentity(candidates.resources,identity,row.scopeResourceId)
  }

  if(category.kind==='system'&&tableExists(db,'resource_folders')){
    let folderRows
    if(hasPositive){
      const inTags=tagCanonicals.map(()=>'?').join(',')
      folderRows=db.prepare(`
        SELECT DISTINCT folder.id AS folderId,folder.resourceType AS scopeResourceType,tags.resourceType AS indexedResourceType
        FROM resource_tags AS tags INDEXED BY idx_resource_tags_canonical
        INNER JOIN resource_folders AS folder ON folder.id=tags.resourceId
        WHERE tags.entityKind='folder' AND folder.pageId=? AND tags.tagCanonical IN (${inTags})
      `).all(category.id,...tagCanonicals)
    }else{
      folderRows=db.prepare('SELECT id AS folderId,resourceType AS scopeResourceType FROM resource_folders WHERE pageId=?').all(category.id)
    }
    for(const row of folderRows){
      const identity=canonicalResourceIdentity(row.scopeResourceType)
      if(!identity||!trustedResourceTable(identity)||typeof row.folderId!=='string'||row.folderId.length===0)continue
      if(!scopedTypeAllowed(identity,q)||!scopedSystemTypeAllowed(identity,category.id))continue
      if(hasPositive&&row.indexedResourceType!==identity)continue
      addScopedIdentity(candidates.folders,identity,row.folderId)
    }
  }
}

function scopedGroupIdsForCategory(db,category,tagCanonicals,q){
  if(!tableExists(db,'media_groups')||!tableExists(db,'media_group_members'))return[]
  const hasPositive=tagCanonicals.length>0
  let rows
  if(hasPositive){
    const inTags=tagCanonicals.map(()=>'?').join(',')
    const categoryClause=category.kind==='system'
      ? 'mg.pageId=?'
      : `EXISTS (
          SELECT 1 FROM media_group_members AS scopedMember
          INNER JOIN category_members AS scopedCategory ON scopedCategory.resourceId=scopedMember.resourceId
          WHERE scopedMember.groupId=mg.id AND scopedCategory.categoryId=?
        )`
    rows=db.prepare(`
      SELECT DISTINCT mg.id AS groupId,mg.pageId,member.resourceType AS memberResourceType,tags.resourceType AS indexedResourceType
      FROM resource_tags AS tags INDEXED BY idx_resource_tags_canonical
      INNER JOIN media_group_members AS member ON member.resourceId=tags.resourceId
      INNER JOIN media_groups AS mg ON mg.id=member.groupId
      WHERE tags.entityKind='resource' AND ${categoryClause} AND tags.tagCanonical IN (${inTags})
    `).all(category.id,...tagCanonicals)
  }else if(category.kind==='system'){
    rows=db.prepare('SELECT id AS groupId,pageId FROM media_groups WHERE pageId=?').all(category.id)
  }else{
    rows=db.prepare(`
      SELECT DISTINCT mg.id AS groupId,mg.pageId,member.resourceType AS memberResourceType,scopedCategory.resourceType AS categoryResourceType
      FROM media_groups AS mg
      INNER JOIN media_group_members AS member ON member.groupId=mg.id
      INNER JOIN category_members AS scopedCategory ON scopedCategory.resourceId=member.resourceId
      WHERE scopedCategory.categoryId=?
    `).all(category.id)
  }
  const groupIds=new Set()
  for(const row of rows){
    if(typeof row.groupId!=='string'||row.groupId.length===0)continue
    if(hasPositive){
      const memberIdentity=canonicalResourceIdentity(row.memberResourceType)
      const indexedIdentity=canonicalResourceIdentity(row.indexedResourceType)
      if(!memberIdentity||memberIdentity!==indexedIdentity||row.indexedResourceType!==indexedIdentity||!trustedResourceTable(memberIdentity)||!scopedTypeAllowed(memberIdentity,q))continue
    }else if(category.kind==='custom'){
      if(canonicalResourceIdentity(row.memberResourceType)!==canonicalResourceIdentity(row.categoryResourceType))continue
    }
    if(category.kind==='system'&&row.pageId!==category.id)continue
    const probe={kind:'mediaGroup',id:row.groupId,groupId:row.groupId,pageId:row.pageId}
    if(filterByCategories(db,[probe],[category.id]).length===0)continue
    groupIds.add(row.groupId)
  }
  return[...groupIds]
}

function collectScopedCandidates(db,q,categories,tagCanonicals){
  const candidates=newScopedCandidates();const tags=[...new Set(tagCanonicals)]
  for(const category of categories){
    selectScopedRows(db,category,tags,q,candidates)
    for(const groupId of scopedGroupIdsForCategory(db,category,tags,q))candidates.groupIds.add(groupId)
  }
  return candidates
}

function resolveTagEntriesScoped(db,entities){
  const result=new Map();const grouped=new Map()
  for(const entity of entities){
    if(!entity||!['resource','folder'].includes(entity.entityKind)||typeof entity.resourceType!=='string'||typeof entity.resourceId!=='string')continue
    const identity=canonicalResourceIdentity(entity.resourceType)
    if(identity!==entity.resourceType||!trustedResourceTable(identity))continue
    const key=eKey(entity.entityKind,identity,entity.resourceId)
    if(result.has(key))continue
    result.set(key,[])
    const groupKey=`${entity.entityKind}::${identity}`
    if(!grouped.has(groupKey))grouped.set(groupKey,{entityKind:entity.entityKind,identity,ids:new Set()})
    grouped.get(groupKey).ids.add(entity.resourceId)
  }
  for(const group of grouped.values()){
    const ids=[...group.ids]
    for(const idChunk of chunks(ids,SCOPED_SQL_CHUNK)){
      const inIds=idChunk.map(()=>'?').join(',')
      const rows=db.prepare(`
        SELECT entityKind,resourceType,resourceId,tagCanonical,tagDisplay
        FROM resource_tags AS tags INDEXED BY idx_resource_tags_entity
        WHERE entityKind=? AND resourceType=? AND resourceId IN (${inIds})
        ORDER BY resourceId,tagCanonical
      `).all(group.entityKind,group.identity,...idChunk)
      for(const row of rows){
        const key=eKey(row.entityKind,row.resourceType,row.resourceId);const entries=result.get(key)
        if(!entries||entries.some((entry)=>entry.tagCanonical===row.tagCanonical))continue
        entries.push({tagCanonical:row.tagCanonical,tagDisplay:row.tagDisplay})
      }
    }
  }
  for(const [key,entries]of result){entries.sort((a,b)=>a.tagCanonical<b.tagCanonical?-1:a.tagCanonical>b.tagCanonical?1:0);result.set(key,entries)}
  return result
}

// ===== _tagEntries from resource_tags (authoritative) or fallback =====
// 内部两阶段收集：先收集全部实体描述符，再单次 resolveTagEntriesBatch（零 N+1）。
// 公开导出签名保持不变（单实体包装），供外部兼容调用。
function resolveTagEntries(db,entityKind,resourceType,resourceId,rawTags){
  const map=resolveTagEntriesBatch(db,[{entityKind,resourceType,resourceId,rawTags}])
  return map.get(eKey(entityKind,resourceType,resourceId))||[]
}

function canonSetFromEntries(entries){return new Set(entries.map(e=>e.tagCanonical))}
function displayTags(entries){return entries.map(e=>e.tagDisplay)}

function passTags(canonSet,inc,anyC,exc){for(const tc of exc)if(canonSet.has(tc))return false;for(const tc of inc)if(!canonSet.has(tc))return false;if(anyC.length>0){let ok=false;for(const tc of anyC)if(canonSet.has(tc)){ok=true;break};if(!ok)return false}return true}

// ===== Sort =====
function sv(e,sort){
  if(e.kind==='resource'){if(sort==='recentlyAdded')return e.createdAt||'';if(sort==='updatedAt')return e.updatedAt||'';if(sort==='name')return(e.name||'').toLowerCase();if(sort==='favorite')return e.isFavorite?'0':'1';return eKey('resource',e.resourceType||'',e.resourceId||e.id)}
  if(sort==='recentlyAdded')return e.createdAt||'';if(sort==='updatedAt')return e.updatedAt||'';if(sort==='name')return(e.displayName||e.name||'').toLowerCase();if(sort==='favorite')return'1';return eKey(e.kind,e.id,e.id)
}
function ek(e){return e.kind==='resource'?eKey('resource',e.resourceType,e.resourceId):eKey(e.kind,e.id,e.id)}

// ===== Ancestors =====
function createAncestorResolver(db){
  // This resolver belongs to one search request, including its broadened set.
  const rows=new Map();let statement=null
  function readFolder(id){
    if(!rows.has(id)){
      if(!statement)statement=db.prepare('SELECT id,pageId,jsonData FROM resource_folders WHERE id=?')
      rows.set(id,statement.get(id)||null)
    }
    return rows.get(id)
  }
  return function resolveAncestors(startFolderId,expectedPageId){
    const chain=[];const seen=new Set();let fid=startFolderId;let depth=0
    while(fid&&depth<MAX_DEPTH){
      if(seen.has(fid))break;seen.add(fid)
      const row=readFolder(fid);if(!row)break
      // Parse per traversal so even malformed non-string names are not shared
      // between independent hits; cache only the raw database row.
      const p=safeParse(row.jsonData);if(!p)break
      if(row.pageId!==expectedPageId)break
      chain.push({folderId:row.id,name:p.name||''})
      fid=p.parentFolderId||null;depth++
    }
    return chain.length>0?chain:null
  }
}

function buildAncestors(db,startFolderId,expectedPageId){
  return createAncestorResolver(db)(startFolderId,expectedPageId)
}

function pageIdsByResource(db, matches) {
  const pageIds = new Map()
  if (matches.length === 0) return pageIds

  const identitiesById = new Map()
  for (const { resourceId, identity } of matches) {
    let identities = identitiesById.get(resourceId)
    if (!identities) {
      identities = new Set()
      identitiesById.set(resourceId, identities)
    }
    identities.add(identity)
  }

  const idBatches = chunks([...identitiesById.keys()])
  for (const pageId of ALLOWED_PAGE_IDS) {
    const table = pageId.replace(/-/g, '_') + '_page'
    if (!tableExists(db, table)) continue
    for (const ids of idBatches) {
      const placeholders = ids.map(() => '?').join(',')
      const rows = db.prepare('SELECT resourceId,resourceType FROM "' + table + '" WHERE resourceId IN (' + placeholders + ')').all(...ids)
      for (const row of rows) {
        const identity = canonicalResourceIdentity(row.resourceType)
        if (identitiesById.get(row.resourceId)?.has(identity)) {
          // Later entries in the canonical page order override earlier memberships.
          pageIds.set(eKey('resource', identity, row.resourceId), pageId)
        }
      }
    }
  }
  return pageIds
}

function customCategoryIdsByResource(db, matches) {
  const categories = new Map()
  if (matches.length === 0 || !tableExists(db, 'category_members')) return categories

  const resourceIds = [...new Set(matches.map(match => match.resourceId))]
  for (const ids of chunks(resourceIds)) {
    const placeholders = ids.map(() => '?').join(',')
    const rows = db.prepare('SELECT categoryId,resourceType,resourceId FROM category_members ' +
      'WHERE resourceId IN (' + placeholders + ') ORDER BY rowid').all(...ids)
    for (const { categoryId, resourceType, resourceId } of rows) {
      const identity = canonicalResourceIdentity(resourceType)
      if (!identity || !/^custom-/.test(categoryId)) continue
      const key = eKey('resource', identity, resourceId)
      let categoryIds = categories.get(key)
      if (!categoryIds) {
        categoryIds = new Set()
        categories.set(key, categoryIds)
      }
      categoryIds.add(categoryId)
    }
  }
  return categories
}

// ===== Collect =====
// 两阶段收集（Phase 18 Round 1 §10.2）：
//   Phase 1 收集全部资源/文件夹描述符（不含 Tag 读取）
//   Phase 2 单次 resolveTagEntriesBatch 批量解析全部 Tag（零 N+1）
//   Phase 3 构建命中实体（过滤顺序与批量化前完全一致）
function collectEntities(db,q,scopedCandidates=null,resolveAncestors=createAncestorResolver(db)){
  const resources=[];const folders=[]
  const inc=q._includeCanonical;const anyC=q._anyCanonical;const exc=q._excludeCanonical
  const rtFilter=q.resourceTypes.length>0?new Set(q.resourceTypes):null

  // ---- Phase 1: 原始收集（无 Tag 读取）----
  const resDescs=[]
  if(scopedCandidates){
    for(const[identity,idSet]of scopedCandidates.resources){
      const table=trustedResourceTable(identity);if(!table)continue
      if(!tableExists(db,table))throw new Error('SCOPED_RESOURCE_TABLE_MISSING')
      for(const idChunk of chunks([...idSet])){
        const inIds=idChunk.map(()=>'?').join(',')
        const rows=db.prepare(`SELECT id,jsonData FROM "${table}" WHERE id IN (${inIds}) AND json_valid(jsonData)=1`).all(...idChunk)
        for(const row of rows){
          const p=safeParse(row.jsonData);if(!p)continue
          const actual=canonicalResourceIdentity(typeof p.resourceType==='string'?p.resourceType:null)
          if(actual!==identity||identityToTableName(actual)!==table)continue
          if(rtFilter&&!rtFilter.has(actual))continue
          resDescs.push({identity:actual,resourceId:row.id,p,table})
        }
      }
    }
  }else{
    for(const table of RESOURCE_TABLES){
      const rows=db.prepare(`SELECT id,jsonData FROM "${table}" WHERE json_valid(jsonData)=1`).all()
      for(const row of rows){
        const p=safeParse(row.jsonData);if(!p)continue
        const identity=canonicalResourceIdentity(typeof p.resourceType==='string'?p.resourceType:null)
        if(!identity||identityToTableName(identity)!==table)continue
        if(rtFilter&&!rtFilter.has(identity))continue
        resDescs.push({identity,resourceId:row.id,p,table})
      }
    }
  }
  const folderDescs=[]
  const hasResourceFolders=tableExists(db,'resource_folders')
  if(hasResourceFolders){
    let fRows
    if(scopedCandidates){
      fRows=[]
      for(const idSet of scopedCandidates.folders.values()){
        for(const idChunk of chunks([...idSet])){
          const inIds=idChunk.map(()=>'?').join(',')
          fRows.push(...db.prepare(`SELECT id,pageId,resourceType,jsonData FROM resource_folders WHERE id IN (${inIds}) AND json_valid(jsonData)=1`).all(...idChunk))
        }
      }
    }else{
      fRows=db.prepare(`SELECT id,pageId,resourceType,jsonData FROM resource_folders WHERE json_valid(jsonData)=1`).all()
    }
    for(const f of fRows){
      if(!ALLOWED_PAGE_IDS.has(f.pageId))continue
      const p=safeParse(f.jsonData);if(!p)continue
      const identity=canonicalResourceIdentity(typeof f.resourceType==='string'?f.resourceType:null)
      if(!identity)continue
      if(scopedCandidates&&(!scopedCandidates.folders.has(identity)||!scopedCandidates.folders.get(identity).has(f.id)))continue
      if(rtFilter&&!rtFilter.has(identity))continue
      folderDescs.push({identity,f,p})
    }
  }

  // ---- Phase 2: 单次批量 Tag 解析（resource + folder 同一批次）----
  const tagEntities=[
    ...resDescs.map(d=>({entityKind:'resource',resourceType:d.identity,resourceId:d.resourceId,rawTags:d.p.tags})),
    ...folderDescs.map(d=>({entityKind:'folder',resourceType:d.identity,resourceId:d.f.id,rawTags:d.p.tags})),
  ]
  const tagMap=scopedCandidates?resolveTagEntriesScoped(db,tagEntities):resolveTagEntriesBatch(db,tagEntities)

  // ---- Phase 3: 过滤命中后批量查询页面归属 ----
  const matches = []
  for(const d of resDescs){
    const { identity, resourceId, p } = d
    const entries=tagMap.get(eKey('resource',identity,resourceId))||[]
    const canonicals=canonSetFromEntries(entries)
    if(!passTags(canonicals,inc,anyC,exc))continue
    if(q._keywordLower){const nl=(p.name||'').toLowerCase();const dl=(p.description||'').toLowerCase();if(!nl.includes(q._keywordLower)&&!dl.includes(q._keywordLower))continue}
    if(q.favorite&&p.isFavorite!==true)continue
    if(q.createdAtFrom){const dte=p.addedDate||p.createdAt;if(!dte||new Date(dte).getTime()<new Date(q.createdAtFrom).getTime())continue}
    if(q.createdAtTo&&new Date(p.addedDate||p.createdAt||0).getTime()>new Date(q.createdAtTo).getTime())continue
    if(q.updatedAtFrom&&(!p.updatedAt||new Date(p.updatedAt).getTime()<new Date(q.updatedAtFrom).getTime()))continue
    if(q.updatedAtTo&&p.updatedAt&&new Date(p.updatedAt).getTime()>new Date(q.updatedAtTo).getTime())continue

    matches.push({ ...d, entries })
  }

  const pageIds = pageIdsByResource(db, matches)
  const categoryIds = customCategoryIdsByResource(db, matches)
  for (const { identity, resourceId, p, table, entries } of matches) {
    const key = eKey('resource', identity, resourceId)
    const pageId = pageIds.get(key) || IDENTITY_TO_DEFAULT_PAGE_ID[identity] || 'other'

    let ancestors=null
    if(p.parentFolderId&&hasResourceFolders){ancestors=resolveAncestors(p.parentFolderId,pageId)}

    resources.push({
      kind:'resource',id:resourceId,name:p.name||'',description:p.description||'',
      tags:displayTags(entries),isFavorite:p.isFavorite===true,
      createdAt:p.addedDate||p.createdAt||null,updatedAt:p.updatedAt||null,
      resourceType:identity,resourceId,pageId,
      reference:{resourceId,resourceType:identity,pageId},
      resourcePayload:{...p},
      parentFolderId:p.parentFolderId||null,ancestors,customCategoryIds:[...categoryIds.get(key) ?? []],
      _availRp:p.resourcePath||null,_availBinding:p.storageBinding??null,
      sourceTable:table,_tagEntries:entries,
    })
  }
  const seenR=new Set();const deduped=[]
  for(const r of resources){const k=eKey('resource',r.resourceType,r.resourceId);if(seenR.has(k))continue;seenR.add(k);deduped.push(r)}

  for(const d of folderDescs){
    const f=d.f,p=d.p,identity=d.identity
    const entries=tagMap.get(eKey('folder',identity,f.id))||[]
    const canonicals=canonSetFromEntries(entries)
    if(!passTags(canonicals,inc,anyC,exc))continue
    if(q._keywordLower){const nl=(p.name||'').toLowerCase();const dl=(p.description||'').toLowerCase();if(!nl.includes(q._keywordLower)&&!dl.includes(q._keywordLower))continue}
    if(q.favorite)continue
    if(q.createdAtFrom){if(!p.createdAt||new Date(p.createdAt).getTime()<new Date(q.createdAtFrom).getTime())continue}
    if(q.createdAtTo&&p.createdAt&&new Date(p.createdAt).getTime()>new Date(q.createdAtTo).getTime())continue
    let ancestors=null
    if(p.parentFolderId) ancestors=resolveAncestors(p.parentFolderId,f.pageId)
    folders.push({kind:'folder',id:f.id,folderId:f.id,pageId:f.pageId,resourceType:identity,name:p.name||'',description:p.description||'',tags:displayTags(entries),cover:p.cachedCoverPath||undefined,parentFolderId:p.parentFolderId||null,ancestors,createdAt:p.createdAt||null,updatedAt:p.updatedAt||null,_availRp:p.physicalFolderPath||null,_availBinding:p.storageBinding??null,_tagEntries:entries})
  }
  return {resources:deduped,folders}
}

// ===== Media groups =====
// 两阶段收集（Phase 18 Round 1 §10.2）：先收集全部成员描述符并做身份验证，
// 再单次 resolveTagEntriesBatch 批量解析 Tag（零 N+1）。
function collectMediaGroups(db,q,scopedCandidates=null){
  const mgs=[];const groupedResIds=new Set()
  const inc=q._includeCanonical;const anyC=q._anyCanonical;const exc=q._excludeCanonical
  if(!tableExists(db,'media_groups')||!tableExists(db,'media_group_members')) return {mgs,groupedResIds}
  if(scopedCandidates&&scopedCandidates.groupIds.size===0)return {mgs,groupedResIds}
  const rtFilter=q.resourceTypes.length>0?new Set(q.resourceTypes):null

  // ---- Phase 1: 组 + 成员 + 身份验证（无 Tag 读取）----
  const groups=[]
  const tagDescriptors=[]
  let mgRows
  if(scopedCandidates){
    mgRows=[]
    for(const idChunk of chunks([...scopedCandidates.groupIds])){
      const inIds=idChunk.map(()=>'?').join(',')
      mgRows.push(...db.prepare(`SELECT id,pageId,displayName,createdAt,updatedAt FROM media_groups WHERE id IN (${inIds})`).all(...idChunk))
    }
  }else{
    mgRows=db.prepare(`SELECT id,pageId,displayName,createdAt,updatedAt FROM media_groups`).all()
  }
  const eligibleGroups=[]
  for(const mg of mgRows){
    if(!ALLOWED_PAGE_IDS.has(mg.pageId))continue
    if(q.createdAtFrom&&(!mg.createdAt||new Date(mg.createdAt).getTime()<new Date(q.createdAtFrom).getTime()))continue
    if(q.createdAtTo&&mg.createdAt&&new Date(mg.createdAt).getTime()>new Date(q.createdAtTo).getTime())continue
    if(q.updatedAtFrom&&(!mg.updatedAt||new Date(mg.updatedAt).getTime()<new Date(q.updatedAtFrom).getTime()))continue
    if(q.updatedAtTo&&mg.updatedAt&&new Date(mg.updatedAt).getTime()>new Date(q.updatedAtTo).getTime())continue
    eligibleGroups.push(mg)
  }

  // Keep the extra raw JSON cache within one group batch. The parsed members
  // retained for tag resolution below are unchanged. Deduplicate resource IDs
  // per physical table; audio/audioFolder still need per-member identity checks.
  for(const groupChunk of chunks(eligibleGroups)){
    const membersByGroup=new Map();const resourcesByTable=new Map()
    const inGroups=groupChunk.map(()=>'?').join(',')
    const memberRows=db.prepare(`SELECT groupId,resourceType,resourceId,role FROM media_group_members WHERE groupId IN (${inGroups}) ORDER BY groupId,sortOrder`).all(...groupChunk.map(mg=>mg.id))
    for(const mem of memberRows){
      if(!membersByGroup.has(mem.groupId))membersByGroup.set(mem.groupId,[])
      membersByGroup.get(mem.groupId).push(mem)
      const identity=canonicalResourceIdentity(mem.resourceType)
      const table=identity&&trustedResourceTable(identity);if(!table)continue
      if(!resourcesByTable.has(table))resourcesByTable.set(table,new Map())
      resourcesByTable.get(table).set(mem.resourceId,null)
    }
    for(const [table,rowsById] of resourcesByTable){
      for(const idChunk of chunks([...rowsById.keys()])){
        const inIds=idChunk.map(()=>'?').join(',')
        const rows=db.prepare(`SELECT id,jsonData FROM "${table}" WHERE id IN (${inIds})`).all(...idChunk)
        for(const row of rows)rowsById.set(row.id,row)
      }
    }

    for(const mg of groupChunk){
      const members=membersByGroup.get(mg.id)||[]
      if(members.length===0)continue

    // (1) allValidMembers：组内所有经过真实身份验证的有效成员。
    //     media_group_members 声明的 resourceType 不可信——必须读取真实资源行，
    //     校验 canonicalResourceIdentity(jsonData.resourceType) 与声明身份、
    //     实际表名三者一致（audio/audioFolder 共表同样按真实身份隔离）。
      const allValidMembers=[]
      for(const mem of members){
        const declIdent=canonicalResourceIdentity(mem.resourceType);if(!declIdent)continue
        const mTable=scopedCandidates?trustedResourceTable(declIdent):identityToTableName(declIdent);if(!mTable)continue
        const mRow=resourcesByTable.get(mTable)?.get(mem.resourceId);if(!mRow)continue
        const mp=safeParse(mRow.jsonData);if(!mp)continue
        const actualIdent=canonicalResourceIdentity(typeof mp.resourceType==='string'?mp.resourceType:null)
        if(!actualIdent||actualIdent!==declIdent||identityToTableName(actualIdent)!==mTable)continue
        tagDescriptors.push({entityKind:'resource',resourceType:actualIdent,resourceId:mem.resourceId,rawTags:mp.tags})
        allValidMembers.push({mem,ident:actualIdent,mp})
      }
      if(allValidMembers.length===0)continue
      groups.push({mg,allValidMembers})
    }
  }

  // ---- Phase 2: 单次批量 Tag 解析 ----
  const tagMap=scopedCandidates?resolveTagEntriesScoped(db,tagDescriptors):resolveTagEntriesBatch(db,tagDescriptors)

  // ---- Phase 3: 构建（语义与批量化前一致）----
  for(const {mg,allValidMembers} of groups){
    for(const vm of allValidMembers){
      vm.entries=tagMap.get(eKey('resource',vm.ident,vm.mem.resourceId))||[]
      vm.canonicals=canonSetFromEntries(vm.entries)
    }

    // (2) eligibleMembers：满足当前 resourceTypes 的成员；未指定时 = allValidMembers。
    const eligibleMembers=rtFilter?allValidMembers.filter(vm=>rtFilter.has(vm.ident)):allValidMembers
    if(eligibleMembers.length===0)continue

    // (3) 展示集合与搜索匹配集合明确分离：
    //     memberCount/tags 按全组展示契约（allValidMembers）；
    //     _tagEntries / matchedMembers / matchedMemberCount 基于 eligibleMembers。
    const displayTags=[];for(const vm of allValidMembers){for(const e of vm.entries){if(!displayTags.includes(e.tagDisplay))displayTags.push(e.tagDisplay)}}
    const groupEntries=[];const seenCanon=new Set()
    for(const vm of eligibleMembers){for(const e of vm.entries){if(!seenCanon.has(e.tagCanonical)){seenCanon.add(e.tagCanonical);groupEntries.push(e)}}}

    // (4) Tag 条件只基于 eligibleMembers 的 Tag 并集（被 resourceTypes 排除的成员不得促成命中）
    if(!passTags(canonSetFromEntries(groupEntries),inc,anyC,exc))continue

    // (5) 成员 keyword 匹配 / matchedMembers / matchedMemberCount 全部基于 eligibleMembers
    const matchedMembers=[]
    for(const vm of eligibleMembers){
      const tagMatch=passTags(vm.canonicals,inc,anyC,exc)
      const kwMatch=!q._keywordLower||(vm.mp.name||'').toLowerCase().includes(q._keywordLower)
      const memberMatches=(inc.length===0&&anyC.length===0&&exc.length===0&&!q._keywordLower)||(tagMatch&&kwMatch)
      if(memberMatches) matchedMembers.push({resourceType:vm.ident,resourceId:vm.mem.resourceId,name:vm.mp.name||'',role:vm.mem.role})
    }
    if(q._keywordLower&&!(mg.displayName||'').toLowerCase().includes(q._keywordLower)&&matchedMembers.length===0)continue
    if(q.favorite)continue

    // 折叠：返回媒体组时，组内全部有效成员不得再作为独立结果重复出现
    for(const vm of allValidMembers){groupedResIds.add(eKey('resource',vm.ident,vm.mem.resourceId))}
    const explicitDisplayName=typeof mg.displayName==='string'?mg.displayName.trim():''
    const mainResourceName=allValidMembers.find(vm=>vm.mem.role==='main')?.mp?.name
    const displayName=explicitDisplayName||(typeof mainResourceName==='string'?mainResourceName.trim():'')
    mgs.push({kind:'mediaGroup',id:mg.id,groupId:mg.id,pageId:mg.pageId,displayName,memberCount:allValidMembers.length,matchedMemberCount:matchedMembers.length,matchedMembers:matchedMembers.slice(0,10),tags:displayTags,createdAt:mg.createdAt||null,updatedAt:mg.updatedAt||null,_tagEntries:groupEntries})
  }
  return {mgs,groupedResIds}
}

// ===== Category filter =====
function filterByCategories(db,entities,categoryIds){
  if(!categoryIds||categoryIds.length===0)return entities
  const sysCats=[];const custCats=[]
  for(const cid of categoryIds){
    const kind=categoryIdKind(cid)
    if(kind==='system')sysCats.push(cid)
    else if(kind==='custom')custCats.push(cid)
    else throw Object.assign(new Error('INVALID_INPUT'),{code:'INVALID_INPUT'})
  }
  if(sysCats.length===0&&custCats.length===0)return entities
  return entities.filter(e=>{
    for(const sc of sysCats){
      if(e.kind==='resource'){const pt=sc.replace(/-/g,'_')+'_page';if(!tableExists(db,pt))continue
        const rows=db.prepare(`SELECT id,resourceType FROM "${pt}" WHERE resourceId=?`).all(e.resourceId)
        for(const r of rows){if(canonicalResourceIdentity(r.resourceType)===e.resourceType)return true}}
      if(e.kind==='folder'&&e.pageId===sc)return true
      if(e.kind==='mediaGroup'&&e.pageId===sc)return true
    }
    for(const cc of custCats){
      if(!tableExists(db,'category_members'))continue
      if(e.kind==='resource'){const rows=db.prepare(`SELECT resourceType FROM category_members WHERE categoryId=? AND resourceId=?`).all(cc,e.resourceId)
        for(const r of rows){if(canonicalResourceIdentity(r.resourceType)===e.resourceType)return true}}
      if(e.kind==='mediaGroup'){const members=db.prepare(`SELECT resourceType,resourceId FROM media_group_members WHERE groupId=?`).all(e.groupId)
        for(const m of members){const mi=canonicalResourceIdentity(m.resourceType);if(!mi)continue
          const rows=db.prepare(`SELECT resourceType FROM category_members WHERE categoryId=? AND resourceId=?`).all(cc,m.resourceId)
          for(const r of rows){if(canonicalResourceIdentity(r.resourceType)===mi)return true}}}
    }
    return false
  })
}

// ===== Facet (from _tagEntries) =====
/** 从实体集合的 _tagEntries 中查找某 canonical tag 的展示值；未找到返回 null */
function findTagDisplay(entities,tc){
  for(const e of entities){
    const ent=(e._tagEntries||[]).find((x)=>x.tagCanonical===tc)
    if(ent)return ent.tagDisplay
  }
  return null
}
function computeFacets(allEntities,broadenSet,anyC){
  const sizeS=allEntities.length
  function countTags(entities,map){
    for(const e of entities){
      const entries=e._tagEntries||[]
      for(const ent of entries){
        const tc=ent.tagCanonical
        map.set(tc,(map.get(tc)||0)+1)
      }
    }
  }
  const tcS=new Map();const tcB=new Map()
  countTags(allEntities,tcS);countTags(broadenSet||[],tcB)
  const facets=[]
  for(const tc of new Set([...tcS.keys(),...tcB.keys()])){
    const inS=tcS.get(tc)||0;const inB=tcB.get(tc)||0
    // tagDisplay 查找顺序：S → B（anyTags 扩展集合）→ tagCanonical 回退
    let display=findTagDisplay(allEntities,tc)
    if(display===null)display=findTagDisplay(broadenSet||[],tc)
    if(display===null)display=tc
    facets.push({tagCanonical:tc,tagDisplay:display,includeCount:inS,excludeCount:sizeS-inS,anyCount:anyC.length===0?inS:sizeS+inB-inS})
  }
  facets.sort((a,b)=>b.includeCount-a.includeCount||a.tagCanonical.localeCompare(b.tagCanonical))
  return facets.slice(0,MAX_FACET)
}

// ===== Sort & paginate =====
function sortAndPaginate(entities,sort,qh,cursor,pageSize){
  entities.sort((a,b)=>{const sa=sv(a,sort);const sb=sv(b,sort);if(sa!==sb)return sa<sb?-1:1;return ek(a)<ek(b)?-1:1})
  const total=entities.length
  let startIdx=0
  if(cursor&&!cursor.invalid){startIdx=entities.findIndex(e=>{const v=sv(e,sort);const k=ek(e);return v>cursor.lastSortValue||(v===cursor.lastSortValue&&k>cursor.lastEntityKey)});if(startIdx<0)startIdx=entities.length}
  const page=entities.slice(startIdx,startIdx+pageSize)
  let nextCursor=null
  if(startIdx+pageSize<total){const last=page[page.length-1];nextCursor=encodeCursor(sort,qh,sv(last,sort),ek(last))}
  return {hits:page,total,nextCursor}
}

// ===== Strip internal fields =====
function stripInternal(hits){for(const h of hits){delete h._availRp;delete h._availBinding;delete h.sourceTable;delete h._tagEntries}}

function prepareScopedSearch(db,q,cursor,warnings,resolveAncestors){
  const categoryResult=validateScopedCategories(db,q.categoryIds)
  if(!categoryResult.ok)return{ok:false,code:categoryResult.code,warnings}
  if(!scopedTagIndexReady(db))return{ok:false,code:'DATABASE_ERROR',warnings}
  try{
    const selectedTags=[...new Set([...q._includeCanonical,...q._anyCanonical])]
    const selectedCandidates=collectScopedCandidates(db,q,categoryResult.categories,selectedTags)
    const selected=collectEntities(db,q,selectedCandidates,resolveAncestors)
    const selectedGroups=collectMediaGroups(db,q,selectedCandidates)
    const finalRes=selected.resources.filter((resource)=>!selectedGroups.groupedResIds.has(eKey('resource',resource.resourceType,resource.resourceId)))
    const all=filterByCategories(db,[...finalRes,...selected.folders,...selectedGroups.mgs],q.categoryIds)

    let broaden=[]
    if(q._anyCanonical.length>0){
      const bq={...q,_anyCanonical:[]}
      // When there are no includeTags, the legacy broaden set is the entire
      // selected category. It is still identity-bounded by the trusted page or
      // direct-membership index before any resource JSON is hydrated.
      const broadenCandidates=collectScopedCandidates(db,bq,categoryResult.categories,q._includeCanonical)
      const broadenEntities=collectEntities(db,bq,broadenCandidates,resolveAncestors)
      const broadenGroups=collectMediaGroups(db,bq,broadenCandidates)
      const broadenResources=broadenEntities.resources.filter((resource)=>!broadenGroups.groupedResIds.has(eKey('resource',resource.resourceType,resource.resourceId)))
      broaden=filterByCategories(db,[...broadenResources,...broadenEntities.folders,...broadenGroups.mgs],q.categoryIds)
    }
    return{ok:true,all,broaden,q,cursor,warnings}
  }catch(error){
    if(error&&error.code==='INVALID_INPUT')return{ok:false,code:'INVALID_INPUT',warnings}
    return{ok:false,code:'DATABASE_ERROR',warnings}
  }
}

// ===== Prepare search (sync, inside DB connection) =====
function prepareSearch(db,rawQuery){
  const nq=normalizeQuery(rawQuery)
  if(!nq.ok)return{ok:false,code:nq.code||'INVALID_INPUT',msg:nq.msg||'',warnings:nq.warnings||[]}
  const q=nq.query;const warnings=nq.warnings
  const cursor=validateCursor(rawQuery.cursor,q.sort,q._queryHash)
  if(cursor&&cursor.invalid)return{ok:false,code:cursor.code,warnings}

  const resolveAncestors=createAncestorResolver(db)
  if(scopedTagQueryEnabled(q))return prepareScopedSearch(db,q,cursor,warnings,resolveAncestors)

  const {resources,folders}=collectEntities(db,q,null,resolveAncestors)
  const {mgs,groupedResIds}=collectMediaGroups(db,q)
  const finalRes=resources.filter(r=>!groupedResIds.has(eKey('resource',r.resourceType,r.resourceId)))
  let all=[...finalRes,...folders,...mgs]

  try{if(q.categoryIds.length>0)all=filterByCategories(db,all,q.categoryIds)}catch(e){if(e.code==='INVALID_INPUT')return{ok:false,code:'INVALID_INPUT',warnings};throw e}

  // Broaden set: remove only anyTags, keep include/exclude and all other constraints
  let broaden=[]
  if(q._anyCanonical.length>0){
    const bq={...q,_anyCanonical:[]}
    const br=collectEntities(db,bq,null,resolveAncestors);const bmg=collectMediaGroups(db,bq)
    let bAll=[...br.resources.filter(r=>!bmg.groupedResIds.has(eKey('resource',r.resourceType,r.resourceId))),...br.folders,...bmg.mgs]
    try{if(q.categoryIds.length>0)bAll=filterByCategories(db,bAll,q.categoryIds)}catch{}
    broaden=bAll
  }

  return{ok:true,all,broaden,q,cursor,warnings}
}

// ===== Apply availability =====
function applyAvailability(entities,availMap,filter){
  for(let i=0;i<entities.length;i++){entities[i].availability=availMap.get(i)||'unknown'}
  if(filter&&filter!=='any'){return entities.filter(e=>e.availability===filter)}
  return entities
}

// ===== Public =====
let __testSearchDbFactory=null
function __setSearchDbFactory(f){__testSearchDbFactory=f}
function __resetSearchDbFactory(){__testSearchDbFactory=null}
function acquireDb(){if(__testSearchDbFactory)return __testSearchDbFactory();if(process.env.VITEST==='true'||process.env.NODE_ENV==='test')throw new Error('TEST_DB_NOT_CONFIGURED');const Database=require('better-sqlite3');const{getDatabasePath}=require('../database/sqlite');return new Database(getDatabasePath())}

function createGlobalSearchService(options={}){
  const open=options.acquireDb||acquireDb
  const availResolver=options.availabilityResolver||null

  return {
    async search(rawQuery){
      // Phase 1: DB read (connection opened and closed)
      let prepared
      const db=open()
      try{prepared=prepareSearch(db,rawQuery||{})}finally{try{if(db&&db.open)db.close()}catch{}}
      if(!prepared.ok)return{hits:[],total:0,nextCursor:null,facets:[],warnings:prepared.warnings||[],error:prepared.code}

      const {all,broaden,q,cursor,warnings}=prepared

      // Phase 2: Single availability batch for S ∪ B (de-duplicated by entityKey)
      if(availResolver){
        const seen=new Map()
        const uniqueEnts=[]
        for(const e of all){
          const key=e.kind==='resource'?eKey('resource',e.resourceType,e.resourceId):eKey(e.kind,e.id,e.id)
          if(!seen.has(key)){seen.set(key,uniqueEnts.length);uniqueEnts.push(e)}
        }
        for(const e of broaden){
          const key=e.kind==='resource'?eKey('resource',e.resourceType,e.resourceId):eKey(e.kind,e.id,e.id)
          if(!seen.has(key)){seen.set(key,uniqueEnts.length);uniqueEnts.push(e)}
        }
        try{
          const avMap=await availResolver.resolveAvailabilityBatch(uniqueEnts.map(e=>({resourcePath:e._availRp||null,storageBinding:e._availBinding??null})))
          // Map status back
          const statusByKey=new Map()
          for(const [idx,status] of avMap){statusByKey.set(uniqueEnts[idx].kind==='resource'?eKey('resource',uniqueEnts[idx].resourceType,uniqueEnts[idx].resourceId):eKey(uniqueEnts[idx].kind,uniqueEnts[idx].id,uniqueEnts[idx].id),status)}
          for(const e of all){const key=e.kind==='resource'?eKey('resource',e.resourceType,e.resourceId):eKey(e.kind,e.id,e.id);e.availability=statusByKey.get(key)||'unknown'}
          for(const e of broaden){const key=e.kind==='resource'?eKey('resource',e.resourceType,e.resourceId):eKey(e.kind,e.id,e.id);e.availability=statusByKey.get(key)||'unknown'}
        }catch(_){for(const e of all)e.availability='unknown';for(const e of broaden)e.availability='unknown'}
      }else{for(const e of all)e.availability='unknown';for(const e of broaden)e.availability='unknown'}

      // Phase 3: Availability filter (before sort/paginate/facet)
      let filteredAll=all;let filteredBroaden=broaden
      if(q.availability&&q.availability!=='any'){
        filteredAll=all.filter(e=>e.availability===q.availability)
        filteredBroaden=broaden.filter(e=>e.availability===q.availability)
      }

      // Phase 4: Facets on complete filtered sets
      const facets=computeFacets(filteredAll,filteredBroaden,q._anyCanonical)

      // Phase 5: Sort & paginate
      const {hits,total,nextCursor}=sortAndPaginate(filteredAll,q.sort,q._queryHash,cursor,q.pageSize)

      // Phase 6: Strip internal fields
      stripInternal(hits)

      return {hits,total,nextCursor,facets,warnings}
    }
  }
}

module.exports={
  createGlobalSearchService,prepareSearch,normalizeQuery,validateCursor,encodeCursor,
  collectEntities,collectMediaGroups,filterByCategories,computeFacets,sortAndPaginate,
  resolveTagEntries,buildAncestors,sv,ek,passTags,stripInternal,
  ALLOWED_PAGE_IDS,IDENTITY_TO_DEFAULT_PAGE_ID,
  __setSearchDbFactory,__resetSearchDbFactory,
}
