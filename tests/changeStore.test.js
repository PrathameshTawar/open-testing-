let WorkspaceChangeStore;

beforeAll(async () => {
  ({ WorkspaceChangeStore } = await import('../dist/changeStore.js'));
});

describe('WorkspaceChangeStore', () => {
  test('add and getRecent returns entries', () => {
    const store = new WorkspaceChangeStore();

    store.add({ filePath: '/tmp/a.ts', extension: '.ts', timestamp: 1, eventType: 'add' });

    expect(store.getRecent(10)).toHaveLength(1);
  });

  test('getRecent returns newest first', () => {
    const store = new WorkspaceChangeStore();

    store.add({ filePath: '/tmp/a.ts', extension: '.ts', timestamp: 1, eventType: 'add' });
    store.add({ filePath: '/tmp/b.ts', extension: '.ts', timestamp: 2, eventType: 'change' });
    store.add({ filePath: '/tmp/c.ts', extension: '.ts', timestamp: 3, eventType: 'unlink' });

    const recent = store.getRecent(3).map((entry) => entry.timestamp);
    expect(recent).toEqual([3, 2, 1]);
  });

  test('maxRecords of 5 keeps the 5 most recent entries', () => {
    const store = new WorkspaceChangeStore(5);

    for (let i = 1; i <= 10; i++) {
      store.add({ filePath: `/tmp/${i}.ts`, extension: '.ts', timestamp: i, eventType: 'change' });
    }

    expect(store.getAll()).toHaveLength(5);
    expect(store.getAll().map((entry) => entry.filePath)).toEqual([
      '/tmp/6.ts',
      '/tmp/7.ts',
      '/tmp/8.ts',
      '/tmp/9.ts',
      '/tmp/10.ts'
    ]);
  });

  test('maxRecords of 0 does not crash', () => {
    const store = new WorkspaceChangeStore(0);

    expect(() => {
      store.add({ filePath: '/tmp/zero.ts', extension: '.ts', timestamp: 1, eventType: 'add' });
    }).not.toThrow();
  });

  test('negative maxRecords throws in the constructor', () => {
    expect(() => new WorkspaceChangeStore(-1)).toThrow();
  });

  test('getByType filters correctly', () => {
    const store = new WorkspaceChangeStore();

    store.add({ filePath: '/tmp/a.ts', extension: '.ts', timestamp: 1, eventType: 'add' });
    store.add({ filePath: '/tmp/b.ts', extension: '.ts', timestamp: 2, eventType: 'change' });

    const changes = store.getByType('change');

    expect(changes).toHaveLength(1);
    expect(changes[0].filePath).toBe('/tmp/b.ts');
  });

  test('getByType for an absent type returns []', () => {
    const store = new WorkspaceChangeStore();

    expect(store.getByType('unlink')).toEqual([]);
  });

  test('100 concurrent add operations all land', async () => {
    const store = new WorkspaceChangeStore();

    await Promise.all(
      Array.from({ length: 100 }, (_, index) =>
        Promise.resolve().then(() => {
          store.add({ filePath: `/tmp/${index}.ts`, extension: '.ts', timestamp: index, eventType: 'change' });
        })
      )
    );

    expect(store.getAll()).toHaveLength(100);
  });
});
