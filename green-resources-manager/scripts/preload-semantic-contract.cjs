'use strict'

const ts = require('typescript')

const DIAGNOSTIC_KEY = 'round23NativeWindowWitness'
const DIAGNOSTIC_CHANNEL = 'round23-native-window-witness'
const REQUIRED_DIAGNOSTIC_FLAGS = [
  ['GRM_SMOKE_TEST', '1'],
  ['GRM_ROUND23_NATIVE_WINDOW_WITNESS', '1'],
]
const OPTIONAL_LAUNCH_GAME_ROW = Object.freeze([
  'launchGame',
  'launch-game',
  3,
  Object.freeze([0, 1, 2]),
  Object.freeze({ optionalTailNullish: 2 }),
])
const OPTIONAL_LAUNCH_GAME_EXPECTED = Object.freeze({
  kind: 'invoke',
  params: 3,
  channel: 'launch-game',
  args: Object.freeze([
    Object.freeze({ kind: 'parameter', index: 0 }),
    Object.freeze({ kind: 'parameter', index: 1 }),
    Object.freeze({ kind: 'parameter', index: 2 }),
  ]),
  optionalTailNullish: 2,
})
const OPTIONAL_SQLITE_SAVE_RESOURCE_ROW = Object.freeze([
  'sqliteSaveResource',
  'sqlite-save-resource',
  3,
  Object.freeze([0, 1, 2]),
  Object.freeze({ optionalTailUndefined: 2 }),
])
const OPTIONAL_SQLITE_SAVE_RESOURCE_EXPECTED = Object.freeze({
  kind: 'invoke',
  params: 3,
  channel: 'sqlite-save-resource',
  args: OPTIONAL_LAUNCH_GAME_EXPECTED.args,
  optionalTailUndefined: 2,
})
const APP_EXIT_READY_EVENT_ROW = Object.freeze([
  'onAppExitRequest', 'app-exit-request', 1, 'payload', 'remove-listener',
  Object.freeze({ readyInvoke: 'app-exit-ready' }),
])
const APP_EXIT_READY_STATEMENT = "void ipcRenderer.invoke('app-exit-ready').catch(() => {})"
const NATIVE_FILE_PATH_ROW = ['getPathForFile', 'webUtils.getPathForFile', 1]

function fail(errors, code, detail) {
  errors.push(code + ': ' + detail)
}

function isProperty(node, receiver, property) {
  return ts.isPropertyAccessExpression(node) &&
    !node.questionDotToken &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === receiver &&
    node.name.text === property
}

function isCall(node, receiver, method) {
  return ts.isCallExpression(node) && !node.questionDotToken && isProperty(node.expression, receiver, method)
}

function stringValue(node) {
  return ts.isStringLiteral(node) ? node.text : null
}

function staticPropertyName(node) {
  if (ts.isIdentifier(node)) return node.text
  if (ts.isStringLiteral(node)) return node.text
  return null
}

function isPlainArrow(node) {
  if (!ts.isArrowFunction(node) || (node.modifiers && node.modifiers.length > 0)) return false
  return node.parameters.every(parameter =>
    ts.isIdentifier(parameter.name) &&
    !parameter.dotDotDotToken &&
    !parameter.questionToken &&
    !parameter.initializer &&
    !parameter.type
  )
}

function parameterNames(arrow) {
  if (!isPlainArrow(arrow)) return null
  const names = arrow.parameters.map(parameter => parameter.name.text)
  return new Set(names).size === names.length ? names : null
}

function isConstDeclaration(statement, name) {
  return ts.isVariableStatement(statement) &&
    (statement.declarationList.flags & ts.NodeFlags.Const) !== 0 &&
    statement.declarationList.declarations.length === 1 &&
    ts.isIdentifier(statement.declarationList.declarations[0].name) &&
    statement.declarationList.declarations[0].name.text === name &&
    Boolean(statement.declarationList.declarations[0].initializer)
}

function isStringCallArgument(node, expected) {
  return ts.isStringLiteral(node) && node.text === expected
}

function argumentIndex(node, names) {
  if (!ts.isIdentifier(node)) return null
  const index = names.indexOf(node.text)
  return index < 0 ? null : index
}

function parseArgumentValue(node, names) {
  const directIndex = argumentIndex(node, names)
  if (directIndex !== null) return { kind: 'parameter', index: directIndex }
  if (!ts.isObjectLiteralExpression(node)) return null

  const fields = []
  const seen = new Set()
  for (const member of node.properties) {
    let key = null
    let value = null
    if (ts.isPropertyAssignment(member)) {
      if (ts.isComputedPropertyName(member.name)) return null
      key = staticPropertyName(member.name)
      value = member.initializer
    } else if (ts.isShorthandPropertyAssignment(member)) {
      if (member.objectAssignmentInitializer) return null
      key = member.name.text
      value = member.name
    } else {
      return null
    }
    const index = argumentIndex(value, names)
    if (key === null || seen.has(key) || index === null) return null
    seen.add(key)
    fields.push({ key, index })
  }
  return fields.length > 0 ? { kind: 'object', fields } : null
}

function expectedArgumentValue(value, parameterCount) {
  if (Number.isInteger(value) && value >= 0 && value < parameterCount) {
    return { kind: 'parameter', index: value }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const fields = []
  const seen = new Set()
  for (const key of Object.keys(value)) {
    const index = value[key]
    if (seen.has(key) || !Number.isInteger(index) || index < 0 || index >= parameterCount) return null
    seen.add(key)
    fields.push({ key, index })
  }
  return fields.length > 0 ? { kind: 'object', fields } : null
}

function expectedInvokeArguments(parameterCount, customArguments) {
  if (customArguments === undefined) {
    return Array.from({ length: parameterCount }, (_, index) => ({ kind: 'parameter', index }))
  }
  if (!Array.isArray(customArguments)) return null
  const values = customArguments.map(value => expectedArgumentValue(value, parameterCount))
  return values.some(value => value === null) ? null : values
}

function isOptionalInvokeBranch(node, names, channel, forwardedParameterCount) {
  if (!ts.isCallExpression(node) || !isCall(node, 'ipcRenderer', 'invoke') ||
      node.typeArguments || node.arguments.length !== forwardedParameterCount + 1 ||
      node.arguments.some(ts.isSpreadElement) ||
      !isStringCallArgument(node.arguments[0], channel)) return false
  return node.arguments.slice(1).every((argument, index) =>
    ts.isIdentifier(argument) && argument.text === names[index]
  )
}

function parseOptionalInvoke(key, initializer, names, errors, expected) {
  const useUndefined = expected === OPTIONAL_SQLITE_SAVE_RESOURCE_EXPECTED
  if (key !== (useUndefined ? 'sqliteSaveResource' : 'launchGame') || names.length !== expected.params ||
      (useUndefined && names.includes('undefined'))) {
    fail(errors, 'API_OPTIONAL_TAIL_CONTRACT', key + ' is not a fixed optional invoke contract')
    return null
  }
  const body = initializer.body
  if (!ts.isConditionalExpression(body)) {
    fail(errors, 'API_OPTIONAL_TAIL_SHAPE', key + ' must use one conditional expression')
    return null
  }
  const condition = body.condition
  const operator = useUndefined ? ts.SyntaxKind.EqualsEqualsEqualsToken : ts.SyntaxKind.EqualsEqualsToken
  if (!ts.isBinaryExpression(condition) || condition.operatorToken.kind !== operator ||
      !ts.isIdentifier(condition.left) || condition.left.text !== names[2] ||
      (useUndefined
        ? !ts.isIdentifier(condition.right) || condition.right.text !== 'undefined'
        : condition.right.kind !== ts.SyntaxKind.NullKeyword)) {
    fail(errors, 'API_OPTIONAL_TAIL_GUARD', key + ' must branch only on its third parameter ' +
      (useUndefined ? '=== undefined' : '== null'))
    return null
  }
  if (!isOptionalInvokeBranch(body.whenTrue, names, expected.channel, 2) ||
      !isOptionalInvokeBranch(body.whenFalse, names, expected.channel, 3)) {
    fail(errors, 'API_OPTIONAL_TAIL_BRANCH', key + ' must forward two arguments when absent and all three otherwise')
    return null
  }
  return expected
}

function parseInvoke(key, initializer, errors, expected) {
  if (!isPlainArrow(initializer)) {
    fail(errors, 'API_FUNCTION_SHAPE', key + ' must be a plain arrow function')
    return null
  }
  const names = parameterNames(initializer)
  if (!names) {
    fail(errors, 'API_PARAMETERS', key + ' has unsupported or duplicate parameters')
    return null
  }
  if (names.includes('ipcRenderer')) {
    fail(errors, 'BINDING_SHADOW', key + ' shadows the bound ipcRenderer receiver')
    return null
  }
  if (expected === OPTIONAL_LAUNCH_GAME_EXPECTED || expected === OPTIONAL_SQLITE_SAVE_RESOURCE_EXPECTED) {
    return parseOptionalInvoke(key, initializer, names, errors, expected)
  }
  if (!ts.isCallExpression(initializer.body) || !isCall(initializer.body, 'ipcRenderer', 'invoke')) {
    fail(errors, 'API_INVOKE_SHAPE', key + ' must return one direct ipcRenderer.invoke call')
    return null
  }
  const call = initializer.body
  if (call.typeArguments || call.arguments.some(ts.isSpreadElement) || call.arguments.length < 1) {
    fail(errors, 'API_INVOKE_ARGUMENTS', key + ' has unsupported invoke arguments')
    return null
  }
  const channel = stringValue(call.arguments[0])
  if (channel === null) {
    fail(errors, 'API_INVOKE_CHANNEL', key + ' must use a fixed string channel')
    return null
  }
  const args = call.arguments.slice(1).map(argument => parseArgumentValue(argument, names))
  if (args.some(argument => argument === null)) {
    fail(errors, 'API_INVOKE_FORWARDING', key + ' has unsupported parameter forwarding')
    return null
  }
  return { kind: 'invoke', params: names.length, channel, args }
}

function parseCallbackForwarder(arrow, callbackName) {
  if (!isPlainArrow(arrow)) return null
  const names = parameterNames(arrow)
  if (!names || !ts.isCallExpression(arrow.body) ||
      arrow.body.questionDotToken || arrow.body.typeArguments ||
      !ts.isIdentifier(arrow.body.expression) ||
      arrow.body.expression.text !== callbackName ||
      arrow.body.arguments.some(ts.isSpreadElement)) return null
  const args = arrow.body.arguments
  if (args.length === 0 && names.length === 0) return 'no-args'
  if (args.length === 1 && names.length === 2 &&
      ts.isIdentifier(args[0]) && args[0].text === names[1]) return 'payload'
  return null
}

function parseRemoveListener(node, channel, listenerName) {
  if (!isCall(node, 'ipcRenderer', 'removeListener') ||
      node.typeArguments ||
      node.arguments.length !== 2 ||
      node.arguments.some(ts.isSpreadElement) ||
      !isStringCallArgument(node.arguments[0], channel) ||
      !ts.isIdentifier(node.arguments[1]) ||
      node.arguments[1].text !== listenerName) return false
  return true
}

function parseIdempotentUnsubscribe(arrow, channel, listenerName, activeName) {
  if (!isPlainArrow(arrow) || arrow.parameters.length !== 0 || !ts.isBlock(arrow.body) ||
      arrow.body.statements.length !== 1) return false
  const statement = arrow.body.statements[0]
  if (!ts.isIfStatement(statement) || statement.elseStatement ||
      !ts.isIdentifier(statement.expression) || statement.expression.text !== activeName ||
      !ts.isBlock(statement.thenStatement) || statement.thenStatement.statements.length !== 2) return false
  const [disable, remove] = statement.thenStatement.statements
  if (!ts.isExpressionStatement(disable) || !ts.isBinaryExpression(disable.expression) ||
      disable.expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
      !ts.isIdentifier(disable.expression.left) || disable.expression.left.text !== activeName ||
      disable.expression.right.kind !== ts.SyntaxKind.FalseKeyword ||
      !ts.isExpressionStatement(remove) ||
      !parseRemoveListener(remove.expression, channel, listenerName)) return false
  return true
}

function parseEvent(key, initializer, expected, errors) {
  if (!isPlainArrow(initializer)) {
    fail(errors, 'API_EVENT_FUNCTION', key + ' must be a plain arrow function')
    return null
  }
  const outerNames = parameterNames(initializer)
  if (!outerNames || outerNames.length !== expected.params) {
    fail(errors, 'API_EVENT_PARAMETERS', key + ' has an unsupported callback signature')
    return null
  }
  if (outerNames.includes('ipcRenderer')) {
    fail(errors, 'BINDING_SHADOW', key + ' shadows the bound ipcRenderer receiver')
    return null
  }

  if (ts.isCallExpression(initializer.body)) {
    const call = initializer.body
    if (!isCall(call, 'ipcRenderer', 'on') ||
        call.typeArguments ||
        call.arguments.length !== 2 ||
        call.arguments.some(ts.isSpreadElement) ||
        !isStringCallArgument(call.arguments[0], expected.channel) ||
        !ts.isIdentifier(call.arguments[1]) ||
        call.arguments[1].text !== outerNames[0] ||
        expected.forward !== 'direct' ||
        expected.cleanup !== 'on-result') {
      fail(errors, 'API_EVENT_DIRECT', key + ' changed direct callback registration semantics')
      return null
    }
    return { kind: 'event', params: outerNames.length, channel: expected.channel, forward: 'direct', cleanup: 'on-result' }
  }

  if (!ts.isBlock(initializer.body)) {
    fail(errors, 'API_EVENT_BODY', key + ' has an unsupported event body')
    return null
  }

  let listenerName = outerNames[0]
  let forward = 'direct'
  let activeName = null
  let subscription = null
  let unsubscribe = null
  let sawListener = false
  let sawActive = false
  let sawReturn = false
  let readinessSignaled = false
  let stage = 0

  for (const statement of initializer.body.statements) {
    if (ts.isVariableStatement(statement)) {
      if (statement.declarationList.declarations.length !== 1) {
        fail(errors, 'API_EVENT_LOCAL', key + ' has unsupported local declarations')
        return null
      }
      const declaration = statement.declarationList.declarations[0]
      if (!ts.isIdentifier(declaration.name) || !declaration.initializer) {
        fail(errors, 'API_EVENT_LOCAL', key + ' has unsupported local declaration shape')
        return null
      }
      if (declaration.name.text === 'ipcRenderer' || outerNames.includes(declaration.name.text)) {
        fail(errors, 'BINDING_SHADOW', key + ' shadows a bound event or preload identifier')
        return null
      }
      const isLet = (statement.declarationList.flags & ts.NodeFlags.Let) !== 0
      const isConst = (statement.declarationList.flags & ts.NodeFlags.Const) !== 0
      if (isLet) {
        if (stage !== 1 || expected.cleanup !== 'remove-listener-idempotent' ||
            declaration.name.text !== 'active' ||
            declaration.initializer.kind !== ts.SyntaxKind.TrueKeyword || sawActive) {
          fail(errors, 'API_EVENT_ORDER', key + ' has an unsupported active-state declaration')
          return null
        }
        activeName = declaration.name.text
        sawActive = true
      } else if (isConst && ts.isArrowFunction(declaration.initializer) && !sawListener) {
        if (stage !== 0) {
          fail(errors, 'API_EVENT_ORDER', key + ' declares its listener after registration')
          return null
        }
        const localParameters = parameterNames(declaration.initializer)
        if (localParameters &&
            (localParameters.includes('ipcRenderer') || localParameters.includes(outerNames[0]))) {
          fail(errors, 'BINDING_SHADOW', key + ' shadows the bound receiver or outer callback')
          return null
        }
        const mode = parseCallbackForwarder(declaration.initializer, outerNames[0])
        if (mode === null) {
          fail(errors, 'API_EVENT_FORWARDER', key + ' has unsupported callback forwarding')
          return null
        }
        listenerName = declaration.name.text
        forward = mode
        sawListener = true
      } else {
        fail(errors, 'API_EVENT_LOCAL', key + ' has an unknown local statement')
        return null
      }
      continue
    }
    if (ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression) &&
        isCall(statement.expression, 'ipcRenderer', 'on') && subscription === null) {
      subscription = statement.expression
      stage = 1
      continue
    }
    if (expected.readyInvoke && !readinessSignaled && stage === 1 && ts.isExpressionStatement(statement) &&
        sameJson(scanTokens(statement.getText().replace(/;$/, '')), scanTokens(APP_EXIT_READY_STATEMENT))) {
      readinessSignaled = true
      continue
    }
    if (ts.isReturnStatement(statement) && statement.expression && !sawReturn) {
      if (stage !== 1 || (expected.readyInvoke && !readinessSignaled)) {
        fail(errors, 'API_EVENT_ORDER', key + ' must register before returning its unsubscribe function')
        return null
      }
      unsubscribe = statement.expression
      sawReturn = true
      stage = 2
      continue
    }
    fail(errors, 'API_EVENT_STATEMENT', key + ' has an unknown event statement')
    return null
  }

  if (!subscription || subscription.arguments.length !== 2 ||
      subscription.typeArguments || subscription.arguments.some(ts.isSpreadElement) ||
      !isStringCallArgument(subscription.arguments[0], expected.channel) ||
      !ts.isIdentifier(subscription.arguments[1]) ||
      subscription.arguments[1].text !== listenerName) {
    fail(errors, 'API_EVENT_SUBSCRIPTION', key + ' changed channel or listener registration')
    return null
  }

  let cleanup = 'none'
  if (unsubscribe) {
    if (!isPlainArrow(unsubscribe) || unsubscribe.parameters.length !== 0) {
      fail(errors, 'API_EVENT_UNSUBSCRIBE', key + ' has an unsupported unsubscribe function')
      return null
    }
    if (ts.isCallExpression(unsubscribe.body) &&
        parseRemoveListener(unsubscribe.body, expected.channel, listenerName)) {
      cleanup = 'remove-listener'
    } else if (activeName && parseIdempotentUnsubscribe(unsubscribe, expected.channel, listenerName, activeName)) {
      cleanup = 'remove-listener-idempotent'
    } else {
      fail(errors, 'API_EVENT_UNSUBSCRIBE', key + ' does not remove the registered listener safely')
      return null
    }
  }

  const actual = { kind: 'event', params: outerNames.length, channel: expected.channel, forward, cleanup }
  if (readinessSignaled) actual.readyInvoke = expected.readyInvoke
  if ((cleanup === 'remove-listener-idempotent') !== sawActive) {
    fail(errors, 'API_EVENT_LIFETIME', key + ' has an unmatched active-state guard')
    return null
  }
  return actual
}

function parseRemover(key, initializer, expected, errors) {
  if (!isPlainArrow(initializer)) {
    fail(errors, 'API_REMOVER_FUNCTION', key + ' must be a plain arrow function')
    return null
  }
  const names = parameterNames(initializer)
  if (!names || !ts.isCallExpression(initializer.body) ||
      !isCall(initializer.body, 'ipcRenderer', 'removeAllListeners') ||
      initializer.body.typeArguments || initializer.body.arguments.length !== 1 ||
      initializer.body.arguments.some(ts.isSpreadElement)) {
    fail(errors, 'API_REMOVER_SHAPE', key + ' must return one direct removeAllListeners call')
    return null
  }
  if (names.includes('ipcRenderer')) {
    fail(errors, 'BINDING_SHADOW', key + ' shadows the bound ipcRenderer receiver')
    return null
  }
  const argument = initializer.body.arguments[0]
  let channel = null
  let mode = 'fixed'
  if (ts.isStringLiteral(argument)) channel = argument.text
  else if (ts.isIdentifier(argument) && names.length === 1 && argument.text === names[0]) mode = 'argument'
  else {
    fail(errors, 'API_REMOVER_CHANNEL', key + ' has an unsupported listener channel')
    return null
  }
  return { kind: 'remover', params: names.length, channel, mode }
}

function sameJson(left, right) {
  return JSON.stringify(left) === JSON.stringify(right)
}

function normalizeManifest(manifest, errors) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest) ||
      manifest.schemaVersion !== 1 ||
      !manifest.expose || manifest.expose.objectName !== 'electronApi' ||
      manifest.expose.globalName !== 'electronAPI' ||
      !manifest.defaultApis || !Array.isArray(manifest.defaultApis.invokes) ||
      !Array.isArray(manifest.defaultApis.events) ||
      !Array.isArray(manifest.defaultApis.removers) ||
      !Array.isArray(manifest.startupListeners) ||
      !manifest.diagnostic) {
    fail(errors, 'MANIFEST_SHAPE', 'manifest is missing a required fixed-contract section')
    return null
  }

  const entries = new Map()
  const add = (key, kind, row, expected) => {
    if (typeof key !== 'string' || key.length === 0 || entries.has(key)) {
      fail(errors, 'MANIFEST_KEY', 'manifest contains an empty or duplicate API key')
      return
    }
    entries.set(key, { kind, row, expected })
  }

  for (const row of manifest.defaultApis.invokes) {
    if (!Array.isArray(row) || (row.length !== 3 && row.length !== 4 && row.length !== 5) ||
        typeof row[0] !== 'string' || typeof row[1] !== 'string' || row[1].length === 0 ||
        !Number.isInteger(row[2]) || row[2] < 0) {
      fail(errors, 'MANIFEST_INVOKE', 'manifest contains an invalid invoke entry')
      continue
    }
    if (row.length === 5 || row[0] === 'sqliteSaveResource') {
      const expected = sameJson(row, OPTIONAL_LAUNCH_GAME_ROW) ? OPTIONAL_LAUNCH_GAME_EXPECTED
        : sameJson(row, OPTIONAL_SQLITE_SAVE_RESOURCE_ROW) ? OPTIONAL_SQLITE_SAVE_RESOURCE_EXPECTED : null
      if (!expected) {
        fail(errors, 'MANIFEST_INVOKE_OPTIONAL', 'only the fixed launchGame and sqliteSaveResource optional tails are approved')
        continue
      }
      add(row[0], 'invoke', row, expected)
      continue
    }
    const args = expectedInvokeArguments(row[2], row[3])
    if (!args) {
      fail(errors, 'MANIFEST_INVOKE_ARGUMENTS', row[0] + ' has invalid argument descriptors')
      continue
    }
    add(row[0], 'invoke', row, { kind: 'invoke', params: row[2], channel: row[1], args })
  }

  const nativeFilePath = manifest.defaultApis.nativeFilePath
  if (nativeFilePath !== undefined) {
    if (!sameJson(nativeFilePath, NATIVE_FILE_PATH_ROW)) {
      fail(errors, 'MANIFEST_NATIVE_FILE_PATH', 'the preload can only resolve a supplied File through webUtils')
    } else {
      add(nativeFilePath[0], 'native-file-path', nativeFilePath, { kind: 'native-file-path', params: 1 })
    }
  }

  for (const row of manifest.defaultApis.events) {
    const forwards = ['direct', 'payload', 'no-args']
    const cleanups = ['on-result', 'none', 'remove-listener', 'remove-listener-idempotent']
    if (Array.isArray(row) && row[0] === 'onAppExitRequest') {
      if (!sameJson(row, APP_EXIT_READY_EVENT_ROW)) {
        fail(errors, 'MANIFEST_EVENT_READY', 'onAppExitRequest requires its fixed subscription readiness signal')
        continue
      }
      add(row[0], 'event', row, {
        kind: 'event', params: row[2], channel: row[1], forward: row[3], cleanup: row[4], readyInvoke: row[5].readyInvoke,
      })
      continue
    }
    if (!Array.isArray(row) || row.length !== 5 ||
        typeof row[0] !== 'string' || typeof row[1] !== 'string' || row[1].length === 0 ||
        !Number.isInteger(row[2]) || row[2] < 1 ||
        !forwards.includes(row[3]) || !cleanups.includes(row[4])) {
      fail(errors, 'MANIFEST_EVENT', 'manifest contains an invalid event entry')
      continue
    }
    const validPair =
      (row[3] === 'direct' && ['on-result', 'none', 'remove-listener'].includes(row[4])) ||
      (row[3] === 'payload' && ['remove-listener', 'remove-listener-idempotent'].includes(row[4])) ||
      (row[3] === 'no-args' && row[4] === 'remove-listener')
    if (!validPair) {
      fail(errors, 'MANIFEST_EVENT_MODE', row[0] + ' has an unsupported event/cleanup combination')
      continue
    }
    add(row[0], 'event', row, {
      kind: 'event', params: row[2], channel: row[1], forward: row[3], cleanup: row[4],
    })
  }

  for (const row of manifest.defaultApis.removers) {
    if (!Array.isArray(row) || row.length !== 4 ||
        typeof row[0] !== 'string' ||
        !Number.isInteger(row[2]) || row[2] < 0 ||
        !['fixed', 'argument'].includes(row[3]) ||
        (row[3] === 'fixed' && (typeof row[1] !== 'string' || row[1].length === 0 || row[2] !== 0)) ||
        (row[3] === 'argument' && (row[1] !== null || row[2] !== 1))) {
      fail(errors, 'MANIFEST_REMOVER', 'manifest contains an invalid listener-remover entry')
      continue
    }
    add(row[0], 'remover', row, { kind: 'remover', params: row[2], channel: row[1], mode: row[3] })
  }

  const diagnostic = manifest.diagnostic
  if (diagnostic.key !== DIAGNOSTIC_KEY ||
      diagnostic.channel !== DIAGNOSTIC_CHANNEL ||
      !Array.isArray(diagnostic.flags) ||
      !sameJson(diagnostic.flags, REQUIRED_DIAGNOSTIC_FLAGS) ||
      diagnostic.params !== 1 ||
      !sameJson(diagnostic.arguments, [{ challenge: 0 }]) ||
      entries.has(DIAGNOSTIC_KEY)) {
    fail(errors, 'MANIFEST_DIAGNOSTIC', 'manifest changed the single approved diagnostic capability')
  }

  if (manifest.startupListeners.length !== 2 ||
      !sameJson(manifest.startupListeners, [
        ['ipcRenderer.on', 'app-ready', 'Electron application is ready'],
        ['window.addEventListener', 'DOMContentLoaded', 'Vue application loaded'],
      ])) {
    fail(errors, 'MANIFEST_STARTUP', 'manifest changed the two fixed lazy startup subscriptions')
  }

  return { entries, keys: Array.from(entries.keys()), diagnostic }
}

function isConstObjectDeclaration(statement, name) {
  return isConstDeclaration(statement, name) &&
    ts.isObjectLiteralExpression(statement.declarationList.declarations[0].initializer)
}

function parseNativeFilePath(initializer, errors) {
  const names = isPlainArrow(initializer) && parameterNames(initializer)
  const body = names && initializer.body
  if (!names || names.length !== 1 || !isCall(body, 'webUtils', 'getPathForFile') ||
      body.arguments.length !== 1 || argumentIndex(body.arguments[0], names) !== 0) {
    fail(errors, 'API_NATIVE_FILE_PATH', 'preload must forward its one File to webUtils.getPathForFile')
    return null
  }
  return { kind: 'native-file-path', params: 1 }
}

function parseElectronRequire(statement, errors, nativeFilePath) {
  if (!ts.isVariableStatement(statement) ||
      (statement.declarationList.flags & ts.NodeFlags.Const) === 0 ||
      statement.declarationList.declarations.length !== 1) {
    fail(errors, 'TOP_LEVEL_REQUIRE', 'first statement must destructure the Electron dependency')
    return false
  }
  const declaration = statement.declarationList.declarations[0]
  const initializer = declaration.initializer
  const bindings = nativeFilePath ? ['contextBridge', 'ipcRenderer', 'webUtils'] : ['contextBridge', 'ipcRenderer']
  if (!ts.isObjectBindingPattern(declaration.name) ||
      !ts.isCallExpression(initializer) ||
      initializer.questionDotToken ||
      initializer.typeArguments ||
      !ts.isIdentifier(initializer.expression) || initializer.expression.text !== 'require' ||
      initializer.arguments.length !== 1 ||
      !isStringCallArgument(initializer.arguments[0], 'electron') ||
      declaration.name.elements.length !== bindings.length ||
      !declaration.name.elements.every((element, index) =>
        ts.isIdentifier(element.name) &&
        element.name.text === bindings[index] &&
        !element.propertyName &&
        !element.dotDotDotToken &&
        !element.initializer
      )) {
    fail(errors, 'TOP_LEVEL_REQUIRE', 'preload must use the declared Electron bindings in order')
    return false
  }
  return true
}

function isProcessGuard(node) {
  return ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken &&
    ts.isTypeOfExpression(node.left) &&
    ts.isIdentifier(node.left.expression) && node.left.expression.text === 'process' &&
    isStringCallArgument(node.right, 'undefined')
}

function flattenAnd(node, parts) {
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
    flattenAnd(node.left, parts)
    flattenAnd(node.right, parts)
  } else {
    parts.push(node)
  }
}

function processEnvValue(node, key) {
  return ts.isPropertyAccessExpression(node) &&
    !node.questionDotToken &&
    node.name.text === key &&
    ts.isPropertyAccessExpression(node.expression) &&
    !node.expression.questionDotToken &&
    node.expression.name.text === 'env' &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === 'process'
}

function isEnvTypeGuard(node) {
  return ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
    ts.isTypeOfExpression(node.left) &&
    ts.isPropertyAccessExpression(node.left.expression) &&
    !node.left.expression.questionDotToken &&
    node.left.expression.name.text === 'env' &&
    ts.isIdentifier(node.left.expression.expression) &&
    node.left.expression.expression.text === 'process' &&
    isStringCallArgument(node.right, 'object')
}

function validateDiagnosticCondition(node, errors) {
  const parts = []
  flattenAnd(node, parts)
  const valid = parts.length === 4 &&
    isProcessGuard(parts[0]) &&
    isEnvTypeGuard(parts[1]) &&
    ts.isBinaryExpression(parts[2]) &&
    parts[2].operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
    processEnvValue(parts[2].left, REQUIRED_DIAGNOSTIC_FLAGS[0][0]) &&
    isStringCallArgument(parts[2].right, '1') &&
    ts.isBinaryExpression(parts[3]) &&
    parts[3].operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
    processEnvValue(parts[3].left, REQUIRED_DIAGNOSTIC_FLAGS[1][0]) &&
    isStringCallArgument(parts[3].right, '1')
  if (!valid) fail(errors, 'DIAGNOSTIC_CONDITION', 'diagnostic must require both exact guarded environment flags')
  return valid
}

function validateDiagnosticAssignment(statement, errors) {
  if (!ts.isBlock(statement) || statement.statements.length !== 1 ||
      !ts.isExpressionStatement(statement.statements[0]) ||
      !ts.isBinaryExpression(statement.statements[0].expression) ||
      statement.statements[0].expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken) {
    fail(errors, 'DIAGNOSTIC_ASSIGNMENT', 'diagnostic branch must contain one fixed API assignment')
    return false
  }
  const assignment = statement.statements[0].expression
  if (!isProperty(assignment.left, 'electronApi', DIAGNOSTIC_KEY) ||
      !isPlainArrow(assignment.right) ||
      assignment.right.parameters.length !== 1 ||
      !ts.isIdentifier(assignment.right.parameters[0].name) ||
      assignment.right.parameters[0].name.text !== 'challenge' ||
      !ts.isCallExpression(assignment.right.body) ||
      !isCall(assignment.right.body, 'ipcRenderer', 'invoke') ||
      assignment.right.body.typeArguments ||
      assignment.right.body.arguments.length !== 2 ||
      assignment.right.body.arguments.some(ts.isSpreadElement) ||
      !isStringCallArgument(assignment.right.body.arguments[0], DIAGNOSTIC_CHANNEL) ||
      !ts.isObjectLiteralExpression(assignment.right.body.arguments[1]) ||
      assignment.right.body.arguments[1].properties.length !== 1 ||
      !ts.isShorthandPropertyAssignment(assignment.right.body.arguments[1].properties[0]) ||
      assignment.right.body.arguments[1].properties[0].name.text !== 'challenge') {
    fail(errors, 'DIAGNOSTIC_ASSIGNMENT', 'diagnostic call must preserve its fixed channel and challenge wrapper')
    return false
  }
  return true
}

function validateStartupListener(statement, expected, errors) {
  if (!Array.isArray(expected) || expected.length !== 3 ||
      expected.some(value => typeof value !== 'string')) {
    fail(errors, 'STARTUP_LISTENER', 'startup contract entry must name one fixed call, event, and message')
    return false
  }
  if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) {
    fail(errors, 'STARTUP_LISTENER', 'startup subscription must be one direct listener call')
    return false
  }
  const call = statement.expression
  const ipc = expected[0] === 'ipcRenderer.on'
  const correctCall = ipc
    ? isCall(call, 'ipcRenderer', 'on')
    : isCall(call, 'window', 'addEventListener')
  const callback = call.arguments[1]
  let logCall = null
  if (callback && isPlainArrow(callback) && callback.parameters.length === 0) {
    if (ts.isCallExpression(callback.body)) {
      logCall = callback.body
    } else if (ts.isBlock(callback.body) && callback.body.statements.length === 1 &&
        ts.isExpressionStatement(callback.body.statements[0]) &&
        ts.isCallExpression(callback.body.statements[0].expression)) {
      logCall = callback.body.statements[0].expression
    }
  }
  if (!correctCall || call.arguments.length !== 2 ||
      call.typeArguments ||
      call.arguments.some(ts.isSpreadElement) ||
      !isStringCallArgument(call.arguments[0], expected[1]) ||
      !logCall ||
      logCall.questionDotToken ||
      logCall.typeArguments ||
      !isProperty(logCall.expression, 'console', 'log') ||
      logCall.arguments.length !== 1 ||
      logCall.arguments.some(ts.isSpreadElement) ||
      !isStringCallArgument(logCall.arguments[0], expected[2])) {
    fail(errors, 'STARTUP_LISTENER', 'startup listener changed channel, callback, or laziness')
    return false
  }
  return true
}

// Pin the isolated-world listener body. This single deferred IPC grant must
// stay behind the browser's trusted-file-drop check and remain off the bridge.
const NATIVE_DROP_LISTENER = `globalThis.addEventListener?.('drop', event => {
  if (!event.isTrusted || !event.dataTransfer) return
  const files = event.dataTransfer.files
  if (files.length === 0 || files.length > 256) return
  const paths = Array.from(files, file => webUtils.getPathForFile(file)).filter(Boolean)
  if (paths.length > 0) void ipcRenderer.invoke('import-register-native-drop', paths).catch(() => {})
}, true)`

function scanTokens(source) {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, source)
  const tokens = []
  while (scanner.scan() !== ts.SyntaxKind.EndOfFileToken) tokens.push(scanner.getTokenText())
  return tokens
}

function analyzePreloadSemantics(source, manifest) {
  const errors = []
  if (typeof source !== 'string') {
    return { ok: false, errors: ['SOURCE_TYPE: preload source must be text'], keys: [], expectedKeys: [], noEagerInvoke: false }
  }
  const expected = normalizeManifest(manifest, errors)
  const topLevel = keys => [...new Set(keys.map(key => key.split('.')[0]))]
  const file = ts.createSourceFile('electron/preload.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  if (file.parseDiagnostics.length > 0) {
    fail(errors, 'SOURCE_PARSE', 'TypeScript AST parser found syntax diagnostics')
    return {
      ok: false, errors, keys: [], expectedKeys: expected ? topLevel(expected.keys) : [], noEagerInvoke: false,
    }
  }

  const statements = file.statements
  if (statements.length !== 7) {
    fail(errors, 'TOP_LEVEL_COUNT', 'preload must contain exactly the seven approved top-level statements')
  }
  if (statements.length < 6) {
    return { ok: false, errors, keys: [], expectedKeys: expected ? topLevel(expected.keys) : [], noEagerInvoke: false }
  }

  parseElectronRequire(statements[0], errors, expected?.entries.has(NATIVE_FILE_PATH_ROW[0]))
  if (!isConstObjectDeclaration(statements[1], 'electronApi')) {
    fail(errors, 'API_OBJECT', 'second statement must define one explicit electronApi object')
  }

  const objectDeclaration = ts.isVariableStatement(statements[1]) &&
    statements[1].declarationList.declarations[0]
  const object = objectDeclaration && ts.isObjectLiteralExpression(objectDeclaration.initializer)
    ? objectDeclaration.initializer
    : null
  const actualKeys = []
  const actualMembers = new Map()
  function collectMembers(literal, prefix = '') {
    const names = new Set()
    for (const member of literal.properties) {
      if (!ts.isPropertyAssignment(member) || ts.isComputedPropertyName(member.name)) {
        fail(errors, 'API_PROPERTY_SHAPE', 'API object contains a spread, computed, or non-assignment property')
        continue
      }
      const name = staticPropertyName(member.name)
      if (name === null || name.includes('.')) {
        fail(errors, 'API_PROPERTY_NAME', 'API property name must be static and unqualified')
        continue
      }
      const key = prefix + name
      if (names.has(name)) fail(errors, 'API_DUPLICATE', 'API object repeats ' + key)
      names.add(name)
      if (!prefix && name === 'dossiers' && ts.isObjectLiteralExpression(member.initializer)) {
        collectMembers(member.initializer, 'dossiers.')
        continue
      }
      actualKeys.push(key)
      if (!actualMembers.has(key)) actualMembers.set(key, [])
      actualMembers.get(key).push(member)
    }
  }
  if (object) collectMembers(object)

  if (expected && object) {
    for (const key of actualKeys) {
      if (!expected.entries.has(key)) fail(errors, 'API_EXTRA', 'API object exposes unapproved key ' + key)
    }
    for (const key of expected.keys) {
      const members = actualMembers.get(key) || []
      if (members.length === 0) {
        fail(errors, 'API_MISSING', 'API object is missing ' + key)
        continue
      }
      if (members.length > 1) continue
      const entry = expected.entries.get(key)
      let actual = null
      if (entry.kind === 'invoke') actual = parseInvoke(key, members[0].initializer, errors, entry.expected)
      else if (entry.kind === 'event') actual = parseEvent(key, members[0].initializer, entry.expected, errors)
      else if (entry.kind === 'remover') actual = parseRemover(key, members[0].initializer, entry.expected, errors)
      else if (entry.kind === 'native-file-path') actual = parseNativeFilePath(members[0].initializer, errors)
      if (actual && !sameJson(actual, entry.expected)) {
        fail(errors, 'API_SEMANTIC_MISMATCH', key + ' no longer matches its explicit IPC contract')
      }
    }
  }

  const conditional = statements[2]
  if (!ts.isIfStatement(conditional) || conditional.elseStatement) {
    fail(errors, 'DIAGNOSTIC_BRANCH', 'third statement must be the one exact optional diagnostic branch')
  } else {
    validateDiagnosticCondition(conditional.expression, errors)
    validateDiagnosticAssignment(conditional.thenStatement, errors)
  }

  const expose = statements[3]
  if (!ts.isExpressionStatement(expose) || !ts.isCallExpression(expose.expression) ||
      !isCall(expose.expression, 'contextBridge', 'exposeInMainWorld') ||
      expose.expression.typeArguments ||
      expose.expression.arguments.length !== 2 ||
      expose.expression.arguments.some(ts.isSpreadElement) ||
      !isStringCallArgument(expose.expression.arguments[0], 'electronAPI') ||
      !ts.isIdentifier(expose.expression.arguments[1]) ||
      expose.expression.arguments[1].text !== 'electronApi') {
    fail(errors, 'EXPOSE', 'preload must expose the single explicit electronAPI object')
  }

  if (!statements[6] || !sameJson(scanTokens(statements[6].getText(file)), scanTokens(NATIVE_DROP_LISTENER))) {
    fail(errors, 'NATIVE_DROP_LISTENER', 'native drop grant must remain deferred behind the trusted-drop check')
  }

  const startup = manifest && Array.isArray(manifest.startupListeners) ? manifest.startupListeners : []
  if (startup.length === 2) {
    validateStartupListener(statements[4], startup[0], errors)
    validateStartupListener(statements[5], startup[1], errors)
  } else {
    fail(errors, 'STARTUP_LISTENER', 'manifest does not define both fixed startup subscriptions')
  }

  return {
    ok: errors.length === 0,
    errors,
    keys: topLevel(actualKeys),
    expectedKeys: expected ? topLevel(expected.keys) : [],
    noEagerInvoke: errors.length === 0,
  }
}

function assessRuntimeKeys(expectedKeys, runtimeKeys, allowedDiagnosticKeys) {
  if (!Array.isArray(expectedKeys) || !Array.isArray(runtimeKeys) ||
      !expectedKeys.every(key => typeof key === 'string') ||
      !runtimeKeys.every(key => typeof key === 'string') ||
      (allowedDiagnosticKeys !== undefined &&
        (!Array.isArray(allowedDiagnosticKeys) ||
          !allowedDiagnosticKeys.every(key => typeof key === 'string') ||
          allowedDiagnosticKeys.length > 1 ||
          allowedDiagnosticKeys.some(key => key !== DIAGNOSTIC_KEY)))) {
    return {
      ok: false,
      missingKeys: [],
      extraKeys: [],
      duplicateKeys: [],
      unexpectedExtraKeys: [],
    }
  }
  const expected = expectedKeys
  const runtime = runtimeKeys
  const allowed = new Set(allowedDiagnosticKeys || [])
  const expectedSet = new Set(expected)
  const runtimeCounts = new Map()
  for (const key of runtime) runtimeCounts.set(key, (runtimeCounts.get(key) || 0) + 1)
  const missingKeys = expected.filter(key => !runtimeCounts.has(key))
  const extraKeys = runtime.filter((key, index) => !expectedSet.has(key) && runtime.indexOf(key) === index)
  const duplicateKeys = Array.from(runtimeCounts.entries())
    .filter(([, count]) => count > 1)
    .map(([key]) => key)
  const unexpectedExtraKeys = extraKeys.filter(key => !allowed.has(key))
  const expectedDuplicates = expected.filter((key, index) => expected.indexOf(key) !== index)
  const diagnosticInDefault = expected.includes(DIAGNOSTIC_KEY)
  return {
    ok: missingKeys.length === 0 && duplicateKeys.length === 0 &&
      unexpectedExtraKeys.length === 0 && expectedDuplicates.length === 0 && !diagnosticInDefault,
    missingKeys,
    extraKeys,
    duplicateKeys,
    unexpectedExtraKeys,
  }
}

module.exports = { analyzePreloadSemantics, assessRuntimeKeys }
