/**
 * Global Search Service (Phase 17 Round 2 v3)
 */
const crypto = require('crypto')
const { canonicalResourceIdentity, identityToTableName } = require('../database/resource-identity')
const { RESOURCE_TABLES } = require('../database/resource-table-map')
const { canonicalizeTag } = require('../utils/tag-normalization')
const { resolveTagEntriesBatch } = require('../utils/tag-batch-resolver')

const ALLOWED_PAGE_IDS = new Set(['games','software','images','single-image','videos','anime-series','novels','websites','audio','other'])
const IDENTITY_TO_DEFAULT_PAGE_ID = Object.freeze({games:'games',software:'software',manga:'images',singleImage:'single-image',video:'videos',videoFolder:'anime-series',novel:'novels',website:'websites',audio:'audio',audioFolder:'audio',other:'other'})
const ALLOWED_SORTS = ['relevance','recentlyAdded','updatedAt','name','favorite']
const ALLOWED_AVAIL = ['any','available','missing','drive-offline','unknown']
const MAX_TAGS=10; const MAX_KW=128; const MAX_PG=100; const DEF_PG=50; const MAX_FACET=200; const MAX_DEPTH=64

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
function buildAncestors(db,startFolderId,expectedPageId){
  const chain=[];const seen=new Set();let fid=startFolderId;let depth=0
  while(fid&&depth<MAX_DEPTH){
    if(seen.has(fid))break;seen.add(fid)
    const row=db.prepare(`SELECT id,jsonData FROM resource_folders WHERE id=?`).get(fid);if(!row)break
    const p=safeParse(row.jsonData);if(!p)break
    // pageId boundary check:
    const fPage=db.prepare(`SELECT pageId FROM resource_folders WHERE id=?`).get(fid)
    if(fPage&&fPage.pageId!==expectedPageId)break
    chain.push({folderId:row.id,name:p.name||''})
    fid=p.parentFolderId||null;depth++
  }
  return chain.length>0?chain:null
}

// ===== Collect =====
// 两阶段收集（Phase 18 Round 1 §10.2）：
//   Phase 1 收集全部资源/文件夹描述符（不含 Tag 读取）
//   Phase 2 单次 resolveTagEntriesBatch 批量解析全部 Tag（零 N+1）
//   Phase 3 构建命中实体（过滤顺序与批量化前完全一致）
function collectEntities(db,q){
  const resources=[];const folders=[]
  const inc=q._includeCanonical;const anyC=q._anyCanonical;const exc=q._excludeCanonical
  const rtFilter=q.resourceTypes.length>0?new Set(q.resourceTypes):null

  // ---- Phase 1: 原始收集（无 Tag 读取）----
  const resDescs=[]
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
  const folderDescs=[]
  if(tableExists(db,'resource_folders')){
    const fRows=db.prepare(`SELECT id,pageId,resourceType,jsonData FROM resource_folders WHERE json_valid(jsonData)=1`).all()
    for(const f of fRows){
      if(!ALLOWED_PAGE_IDS.has(f.pageId))continue
      const p=safeParse(f.jsonData);if(!p)continue
      const identity=canonicalResourceIdentity(typeof f.resourceType==='string'?f.resourceType:null)
      if(!identity)continue
      if(rtFilter&&!rtFilter.has(identity))continue
      folderDescs.push({identity,f,p})
    }
  }

  // ---- Phase 2: 单次批量 Tag 解析（resource + folder 同一批次）----
  const tagMap=resolveTagEntriesBatch(db,[
    ...resDescs.map(d=>({entityKind:'resource',resourceType:d.identity,resourceId:d.resourceId,rawTags:d.p.tags})),
    ...folderDescs.map(d=>({entityKind:'folder',resourceType:d.identity,resourceId:d.f.id,rawTags:d.p.tags})),
  ])

  // ---- Phase 3: 构建命中（过滤顺序与批量化前一致）----
  for(const d of resDescs){
    const identity=d.identity,resourceId=d.resourceId,p=d.p,table=d.table
    const entries=tagMap.get(eKey('resource',identity,resourceId))||[]
    const canonicals=canonSetFromEntries(entries)
    if(!passTags(canonicals,inc,anyC,exc))continue
    if(q._keywordLower){const nl=(p.name||'').toLowerCase();const dl=(p.description||'').toLowerCase();if(!nl.includes(q._keywordLower)&&!dl.includes(q._keywordLower))continue}
    if(q.favorite&&p.isFavorite!==true)continue
    if(q.createdAtFrom){const dte=p.addedDate||p.createdAt;if(!dte||new Date(dte).getTime()<new Date(q.createdAtFrom).getTime())continue}
    if(q.createdAtTo&&new Date(p.addedDate||p.createdAt||0).getTime()>new Date(q.createdAtTo).getTime())continue
    if(q.updatedAtFrom&&(!p.updatedAt||new Date(p.updatedAt).getTime()<new Date(q.updatedAtFrom).getTime()))continue
    if(q.updatedAtTo&&p.updatedAt&&new Date(p.updatedAt).getTime()>new Date(q.updatedAtTo).getTime())continue

    let pageId=IDENTITY_TO_DEFAULT_PAGE_ID[identity]||'other'
    for(const pid of ALLOWED_PAGE_IDS){const pt=pid.replace(/-/g,'_')+'_page';if(!tableExists(db,pt))continue
      const rows=db.prepare(`SELECT resourceType FROM "${pt}" WHERE resourceId=?`).all(resourceId)
      for(const r of rows){if(canonicalResourceIdentity(r.resourceType)===identity){pageId=pid;break}}}

    const catIds=[]
    if(tableExists(db,'category_members')){
      const cRows=db.prepare(`SELECT categoryId,resourceType FROM category_members WHERE resourceId=?`).all(resourceId)
      for(const cr of cRows){if(canonicalResourceIdentity(cr.resourceType)===identity&&cr.categoryId&&/^custom-/.test(cr.categoryId))catIds.push(cr.categoryId)}
    }

    let ancestors=null
    if(p.parentFolderId&&tableExists(db,'resource_folders')){ancestors=buildAncestors(db,p.parentFolderId,pageId)}

    resources.push({
      kind:'resource',id:resourceId,name:p.name||'',description:p.description||'',
      tags:displayTags(entries),isFavorite:p.isFavorite===true,
      createdAt:p.addedDate||p.createdAt||null,updatedAt:p.updatedAt||null,
      resourceType:identity,resourceId,pageId,
      reference:{resourceId,resourceType:identity,pageId},
      resourcePayload:{...p},
      parentFolderId:p.parentFolderId||null,ancestors,customCategoryIds:[...new Set(catIds)],
      _availRp:p.resourcePath||null,_availBinding:p.storageBinding||null,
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
    if(p.parentFolderId) ancestors=buildAncestors(db,p.parentFolderId,f.pageId)
    folders.push({kind:'folder',id:f.id,folderId:f.id,pageId:f.pageId,resourceType:identity,name:p.name||'',description:p.description||'',tags:displayTags(entries),cover:p.cachedCoverPath||undefined,parentFolderId:p.parentFolderId||null,ancestors,createdAt:p.createdAt||null,updatedAt:p.updatedAt||null,_availRp:p.physicalFolderPath||null,_availBinding:p.storageBinding||null,_tagEntries:entries})
  }
  return {resources:deduped,folders}
}

// ===== Media groups =====
// 两阶段收集（Phase 18 Round 1 §10.2）：先收集全部成员描述符并做身份验证，
// 再单次 resolveTagEntriesBatch 批量解析 Tag（零 N+1）。
function collectMediaGroups(db,q){
  const mgs=[];const groupedResIds=new Set()
  const inc=q._includeCanonical;const anyC=q._anyCanonical;const exc=q._excludeCanonical
  if(!tableExists(db,'media_groups')||!tableExists(db,'media_group_members')) return {mgs,groupedResIds}
  const rtFilter=q.resourceTypes.length>0?new Set(q.resourceTypes):null

  // ---- Phase 1: 组 + 成员 + 身份验证（无 Tag 读取）----
  const groups=[]
  const tagDescriptors=[]
  const mgRows=db.prepare(`SELECT id,pageId,displayName,createdAt,updatedAt FROM media_groups`).all()
  for(const mg of mgRows){
    if(!ALLOWED_PAGE_IDS.has(mg.pageId))continue
    const members=db.prepare(`SELECT resourceType,resourceId,role FROM media_group_members WHERE groupId=? ORDER BY sortOrder`).all(mg.id)
    if(members.length===0)continue
    if(q.createdAtFrom&&(!mg.createdAt||new Date(mg.createdAt).getTime()<new Date(q.createdAtFrom).getTime()))continue
    if(q.createdAtTo&&mg.createdAt&&new Date(mg.createdAt).getTime()>new Date(q.createdAtTo).getTime())continue
    if(q.updatedAtFrom&&(!mg.updatedAt||new Date(mg.updatedAt).getTime()<new Date(q.updatedAtFrom).getTime()))continue
    if(q.updatedAtTo&&mg.updatedAt&&new Date(mg.updatedAt).getTime()>new Date(q.updatedAtTo).getTime())continue

    // (1) allValidMembers：组内所有经过真实身份验证的有效成员。
    //     media_group_members 声明的 resourceType 不可信——必须读取真实资源行，
    //     校验 canonicalResourceIdentity(jsonData.resourceType) 与声明身份、
    //     实际表名三者一致（audio/audioFolder 共表同样按真实身份隔离）。
    const allValidMembers=[]
    for(const mem of members){
      const declIdent=canonicalResourceIdentity(mem.resourceType);if(!declIdent)continue
      const mTable=identityToTableName(declIdent);if(!mTable)continue
      const mRow=db.prepare(`SELECT jsonData FROM "${mTable}" WHERE id=?`).get(mem.resourceId);if(!mRow)continue
      const mp=safeParse(mRow.jsonData);if(!mp)continue
      const actualIdent=canonicalResourceIdentity(typeof mp.resourceType==='string'?mp.resourceType:null)
      if(!actualIdent||actualIdent!==declIdent||identityToTableName(actualIdent)!==mTable)continue
      tagDescriptors.push({entityKind:'resource',resourceType:actualIdent,resourceId:mem.resourceId,rawTags:mp.tags})
      allValidMembers.push({mem,ident:actualIdent,mp})
    }
    if(allValidMembers.length===0)continue
    groups.push({mg,allValidMembers})
  }

  // ---- Phase 2: 单次批量 Tag 解析 ----
  const tagMap=resolveTagEntriesBatch(db,tagDescriptors)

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
    mgs.push({kind:'mediaGroup',id:mg.id,groupId:mg.id,pageId:mg.pageId,displayName:mg.displayName||'',memberCount:allValidMembers.length,matchedMemberCount:matchedMembers.length,matchedMembers:matchedMembers.slice(0,10),tags:displayTags,createdAt:mg.createdAt||null,updatedAt:mg.updatedAt||null,_tagEntries:groupEntries})
  }
  return {mgs,groupedResIds}
}

// ===== Category filter =====
function filterByCategories(db,entities,categoryIds){
  if(!categoryIds||categoryIds.length===0)return entities
  const sysCats=[];const custCats=[]
  for(const cid of categoryIds){
    if(!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,63}$/.test(cid))throw Object.assign(new Error('INVALID_INPUT'),{code:'INVALID_INPUT'})
    if(ALLOWED_PAGE_IDS.has(cid))sysCats.push(cid)
    else if(/^custom-[a-z0-9]+$/.test(cid))custCats.push(cid)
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

// ===== Prepare search (sync, inside DB connection) =====
function prepareSearch(db,rawQuery){
  const nq=normalizeQuery(rawQuery)
  if(!nq.ok)return{ok:false,code:nq.code||'INVALID_INPUT',msg:nq.msg||'',warnings:nq.warnings||[]}
  const q=nq.query;const warnings=nq.warnings
  const cursor=validateCursor(rawQuery.cursor,q.sort,q._queryHash)
  if(cursor&&cursor.invalid)return{ok:false,code:cursor.code,warnings}

  const {resources,folders}=collectEntities(db,q)
  const {mgs,groupedResIds}=collectMediaGroups(db,q)
  const finalRes=resources.filter(r=>!groupedResIds.has(eKey('resource',r.resourceType,r.resourceId)))
  let all=[...finalRes,...folders,...mgs]

  try{if(q.categoryIds.length>0)all=filterByCategories(db,all,q.categoryIds)}catch(e){if(e.code==='INVALID_INPUT')return{ok:false,code:'INVALID_INPUT',warnings};throw e}

  // Broaden set: remove only anyTags, keep include/exclude and all other constraints
  let broaden=[]
  if(q._anyCanonical.length>0){
    const bq={...q,_anyCanonical:[]}
    const br=collectEntities(db,bq);const bmg=collectMediaGroups(db,bq)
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
          const avMap=await availResolver.resolveAvailabilityBatch(uniqueEnts.map(e=>({resourcePath:e._availRp||null,storageBinding:e._availBinding||null})))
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
