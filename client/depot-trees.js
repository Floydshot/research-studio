(function () {
  'use strict';

  const startingTrees = [
    ['giant-sequoia', 'Giant sequoia'],
    ['african-baobab', 'African baobab'],
    ['cedar-of-lebanon', 'Cedar of Lebanon'],
    ['montezuma-cypress', 'Montezuma cypress'],
    ['scots-pine', 'Scots pine']
  ];
  const treeCatalog = [...startingTrees, ['oak-tree', 'Oak tree']];
  const options = Object.freeze(treeCatalog.map(([id, name]) =>
    Object.freeze({ id, name, src: '/client/depot-trees/' + id + '.svg' })
  ));
  const byId = new Map(options.map(tree => [tree.id, tree]));
  const get = id => byId.get(id);
  const has = id => byId.has(id);

  function hash(text) {
    let value = 2166136261;
    for (const character of text) value = Math.imul(value ^ character.charCodeAt(0), 16777619);
    return value >>> 0;
  }

  function assign(project, depots, saved = {}) {
    const order = startingTrees.map(([id]) => id)
      .sort((a, b) => hash(project + ':' + a) - hash(project + ':' + b));
    const uses = new Map(order.map(id => [id, 0]));
    const result = {};
    for (const depot of depots) {
      const current = saved?.[depot];
      if (!has(current)) continue;
      result[depot] = current;
      if (uses.has(current)) uses.set(current, uses.get(current) + 1);
    }
    for (const depot of depots) {
      if (Object.hasOwn(result, depot)) continue;
      const next = order.reduce((least, id) => uses.get(id) < uses.get(least) ? id : least);
      result[depot] = next;
      uses.set(next, uses.get(next) + 1);
    }
    return result;
  }

  const registry = Object.freeze({ options, get, has, assign });
  if (typeof module !== 'undefined' && module.exports) module.exports = registry;
  else window.DepotTrees = registry;
})();
