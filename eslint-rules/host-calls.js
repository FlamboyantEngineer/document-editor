// Every asynchronous host adapter call goes through hostResult() (specs/HOST-ADAPTERS.md, DOCE-HOST-1.29):
// an adapter method is called only inside a function typed `HostCall`, and only `hostResult` calls
// a `HostCall`. An adapter method that hands its call on to another adapter, as a wrapper does,
// passes the contract on to its own caller.

import ts from 'typescript';

const HOST_SOURCE = /\/src\/host\/[^/]+\.ts$/;
const HELPER_FILE = /\/src\/host\/host-result\.ts$/;
const CALL_TYPE = 'HostCall';

/** Whether a symbol is a member of an interface or type declared in `src/host/`. */
function isHostMember(symbol) {
  return (symbol?.declarations ?? []).some((declaration) => {
    const owner = declaration.parent;
    const isMember = ts.isPropertySignature(declaration) || ts.isMethodSignature(declaration);
    const isDeclaredType =
      owner !== undefined && (ts.isInterfaceDeclaration(owner) || ts.isTypeLiteralNode(owner));
    const file = declaration.getSourceFile().fileName.replaceAll('\\', '/');
    return isMember && isDeclaredType && HOST_SOURCE.test(file);
  });
}

/** Whether a type is a promise, or a union holding one. */
function isPromise(type) {
  if (type.isUnion()) return type.types.some(isPromise);
  return type.getSymbol()?.getName() === 'Promise';
}

/** The nearest function around `node`, or null at the top of the module. */
function enclosingFunction(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (
      current.type === 'ArrowFunctionExpression' ||
      current.type === 'FunctionExpression' ||
      current.type === 'FunctionDeclaration'
    ) {
      return current;
    }
  }
  return null;
}

/** Whether a type is the `HostCall` alias, or a union holding it. */
function isHostCall(type) {
  if (type?.aliasSymbol?.getName() === CALL_TYPE) return true;
  return type?.isUnion() === true && type.types.some(isHostCall);
}

/**
 * The adapter member a call's callee names: `adapter.method(…)`, `method.call(adapter, …)`, or
 * `method(…)` for a method destructured from the adapter.
 */
function calledMember(callee, services, checker) {
  if (callee.type === 'MemberExpression' && !callee.computed) {
    const name = callee.property.name;
    if ((name === 'call' || name === 'apply') && callee.object.type !== 'Super') {
      const inner = calledMember(callee.object, services, checker);
      if (inner) return inner;
    }
    const member = services.esTreeNodeToTSNodeMap.get(callee);
    return isHostMember(checker.getSymbolAtLocation(member.name)) ? name : null;
  }
  if (callee.type === 'Identifier') {
    const declaration = checker.getSymbolAtLocation(services.esTreeNodeToTSNodeMap.get(callee))
      ?.declarations?.[0];
    if (!declaration || !ts.isBindingElement(declaration)) return null;
    const pattern = declaration.parent;
    if (!ts.isObjectBindingPattern(pattern)) return null;
    const key = declaration.propertyName ?? declaration.name;
    if (!ts.isIdentifier(key)) return null;
    const property = checker.getTypeAtLocation(pattern).getProperty(key.text);
    return isHostMember(property) ? key.text : null;
  }
  return null;
}

/** Whether `fn` is a method, or a property's value, of an object written as a host adapter. */
function isAdapterMethod(fn, services, checker) {
  const property = fn.parent;
  if (property?.type !== 'Property' || property.computed || property.value !== fn) return false;
  const key = property.key.type === 'Identifier' ? property.key.name : property.key.value;
  const object = services.esTreeNodeToTSNodeMap.get(property.parent);
  const contextual = checker.getContextualType(object);
  const members = contextual?.isUnion() ? contextual.types : contextual ? [contextual] : [];
  return members.some((type) => isHostMember(type.getProperty(String(key))));
}

export const hostCalls = {
  meta: {
    type: 'problem',
    docs: { description: 'Call asynchronous host adapter methods only through hostResult().' },
    messages: {
      bare: "Call the host adapter method '{{name}}' inside hostResult(() => …), which reads a throw or a rejection as `unavailable` (DOCE-HOST-1.29).",
      call: 'Only hostResult() calls a HostCall (DOCE-HOST-1.29).',
    },
    schema: [],
  },
  create(context) {
    const services = context.sourceCode.parserServices;
    if (!services?.program) return {};
    const checker = services.program.getTypeChecker();
    const isHelperFile = HELPER_FILE.test(context.filename.replaceAll('\\', '/'));
    return {
      CallExpression(node) {
        const call = services.esTreeNodeToTSNodeMap.get(node);
        if (!isHelperFile && isHostCall(checker.getTypeAtLocation(call.expression))) {
          context.report({ node, messageId: 'call' });
          return;
        }
        const name = calledMember(node.callee, services, checker);
        if (!name || !isPromise(checker.getTypeAtLocation(call))) return;
        const fn = enclosingFunction(node);
        const typed = fn && checker.getContextualType(services.esTreeNodeToTSNodeMap.get(fn));
        if (isHostCall(typed) || (fn && isAdapterMethod(fn, services, checker))) return;
        context.report({ node, messageId: 'bare', data: { name } });
      },
    };
  },
};
