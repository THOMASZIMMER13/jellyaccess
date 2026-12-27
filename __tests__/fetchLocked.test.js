// Écran verrouillé, Android met les minuteries JavaScript en pause. Une réponse
// du serveur doit arriver quand même (correctif patches/whatwg-fetch) : sans
// cela, l'épisode suivant n'était connu qu'à l'ouverture de l'app.
describe('fetch, minuteries en pause (écran verrouillé)', () => {
  let xhrs;
  let load;
  beforeEach(() => {
    jest.resetModules();
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
    xhrs = [];
    global.XMLHttpRequest = class {
      constructor() {
        this.status = 200;
        this.statusText = 'OK';
        this.responseURL = 'http://s/x';
        this.response = '{"ok":1}';
        xhrs.push(this);
      }
      open() {}
      setRequestHeader() {}
      getAllResponseHeaders() {
        return '';
      }
      send() {}
      abort() {}
    };
    load = () => jest.requireActual('whatwg-fetch').fetch;
  });
  afterEach(() => {
    jest.useRealTimers();
    delete global.XMLHttpRequest;
  });

  it('la réponse arrive sans qu’aucune minuterie ne tourne', async () => {
    const p = load()('http://s/x', { timeoutMs: 3000 });
    expect(xhrs[0].timeout).toBe(3000); // délai compté par le système
    xhrs[0].onload();
    const res = await p;
    expect(res.status).toBe(200);
  });

  it('erreur réseau et délai dépassé aussi', async () => {
    const f = load();
    const a = f('http://s/x');
    xhrs[0].onerror();
    await expect(a).rejects.toThrow('Network request failed');
    const b = f('http://s/x');
    xhrs[1].ontimeout();
    await expect(b).rejects.toThrow('timed out');
  });
});
