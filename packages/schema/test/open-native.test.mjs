import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BRIDGE_MESSAGE_CATALOG,
  BRIDGE_PAGE_TYPES,
  collectContainerTemplateVars,
  findContainerPrototypePollution,
  isKnownBridgePageType,
  isValidNativePresentation,
  isValidNativeRoute,
  isValidNativeScheme,
  normalizeBoardSurface,
  validateDocument,
} from '@miyoo/schema';

test('[业务] schema：openNative 动作与全部字段在 canvas.json / profile.json 中合法通过且保留 presentation', () => {
  const openNativeSpec = {
    action: 'openNative',
    route: '/goods/share/${goodsId}',
    routePath: 'target.route',
    scheme: 'myshop://share?goodsId=${goodsId}',
    schemePath: 'target.scheme',
    params: { from: 'h5', sku: '${skuId}', count: 1, vip: true },
    paramPaths: { goodsId: 'item.id', channel: 'meta.channel' },
    platform: 'ios',
    presentation: 'sheet',
    targetBoardId: 'ios-share-sheet',
    targetTitle: '分享商品',
  };

  const canvasDoc = {
    schema: 'miyoo/0',
    services: [
      {
        id: 'shop-web',
        container: {
          kind: 'app',
          bridge: {
            global: 'ShopBridge',
            handlers: {
              native: {
                methodPath: 'cmd',
                methods: { share: openNativeSpec },
              },
            },
            legacy: {
              webkitHandler: 'webViewApp',
              calls: { 101: { ...openNativeSpec, label: '分享' } },
            },
          },
        },
      },
    ],
    scenes: [
      {
        id: 'ios-share-sheet',
        title: '分享商品',
        source: {
          kind: 'native-app',
          platform: 'ios',
          route: '/goods/share',
          scheme: 'myshop://share',
          presentation: 'sheet',
        },
      },
    ],
  };
  assert.deepEqual(validateDocument('canvas', canvasDoc), []);

  const profileDoc = {
    schema: 'miyoo/0',
    id: 'demo-proj',
    services: [
      {
        id: 'shop-web',
        origin: 'https://shop.example.com',
        container: canvasDoc.services[0].container,
      },
    ],
  };
  assert.deepEqual(validateDocument('profile', profileDoc), []);

  // openNative 动态变量不计入 container.defaults 缺失告警
  assert.deepEqual([...collectContainerTemplateVars(canvasDoc.services[0].container)], []);

  // normalizeBoardSurface 保留 presentation: sheet | modal | page
  assert.equal(normalizeBoardSurface(canvasDoc.scenes[0]).presentation, 'sheet');
  assert.equal(normalizeBoardSurface({ source: { kind: 'native-app', platform: 'android', presentation: 'modal' } }).presentation, 'modal');
  assert.equal(normalizeBoardSurface({ source: { kind: 'native-app', platform: 'ios', presentation: 'invalid' } }).presentation, null);
});

test('[安全] schema：拒绝危险原生协议、控制字符、参数注入与原型污染路径', () => {
  assert.equal(isValidNativeRoute('/goods/share'), true);
  assert.equal(isValidNativeRoute('com.demo.ShareActivity'), true);
  assert.equal(isValidNativeRoute('-flag'), false);
  assert.equal(isValidNativeRoute('javascript:alert(1)'), false);
  assert.equal(isValidNativeRoute('myshop://share'), false);
  assert.equal(isValidNativeRoute('/a;rm -rf /'), false);
  assert.equal(isValidNativeRoute('/a\nb'), false);

  assert.equal(isValidNativeScheme('myshop://share?id=1&from=h5'), true);
  assert.equal(isValidNativeScheme('javascript:alert(1)'), false);
  assert.equal(isValidNativeScheme('data:text/html,<script>'), false);
  assert.equal(isValidNativeScheme('file:///etc/passwd'), false);
  assert.equal(isValidNativeScheme('myshop://share;id=1'), false);
  assert.equal(isValidNativeScheme('myshop://share|cat'), false);

  assert.equal(isValidNativePresentation('page'), true);
  assert.equal(isValidNativePresentation('sheet'), true);
  assert.equal(isValidNativePresentation('modal'), true);
  assert.equal(isValidNativePresentation('popup'), false);

  const polluted = {
    kind: 'app',
    bridge: {
      global: 'ShopBridge',
      handlers: {
        native: {
          methodPath: '__proto__.cmd',
          methods: {
            open: {
              action: 'openNative',
              routePath: 'a.constructor.b',
              schemePath: 'target.prototype',
              paramPaths: { goodsId: 'item.__proto__.id' },
            },
          },
        },
      },
    },
  };
  const hits = findContainerPrototypePollution(polluted, '/container');
  assert.ok(hits.length >= 4, `应拦截全部原型链路径，实际 ${hits.length}`);

  const badDoc = {
    schema: 'miyoo/0',
    services: [{
      id: 'shop-web',
      container: {
        kind: 'app',
        bridge: {
          global: 'ShopBridge',
          handlers: {
            native: {
              methods: {
                open: { action: 'openNative', scheme: 'javascript:alert(1)' },
              },
            },
          },
        },
      },
    }],
  };
  assert.ok(validateDocument('canvas', badDoc).length > 0);
});

test('[业务] bridge-messages：OPEN_NATIVE 登记为页面桥发出的跨端调用消息', () => {
  assert.equal(BRIDGE_PAGE_TYPES.OPEN_NATIVE, 'open-native');
  assert.equal(isKnownBridgePageType('open-native'), true);
  assert.deepEqual(BRIDGE_MESSAGE_CATALOG.pageMessages[BRIDGE_PAGE_TYPES.OPEN_NATIVE], {
    direction: 'page->host',
    sender: 'bridge',
    envelopeAuth: true,
    fields: ['route', 'scheme', 'params', 'platform', 'presentation', 'targetBoardId', 'targetTitle', 'label'],
    nestedForwarding: false,
  });
});
