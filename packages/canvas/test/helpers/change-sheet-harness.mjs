export const cartPage = {
  sceneId: 'cart',
  sceneTitle: '购物车',
  route: '/cart',
  device: { w: 390, h: 844 },
  serviceId: 'shop-web',
};

export const checkoutButton = {
  selector: 'button.buy',
  tag: 'button',
  text: '去结算按钮',
};

export const validBindings = {
  projectId: 'proj-mall',
  services: {
    'shop-web': { agentId: 'agent-mall', label: '商城 Agent', channel: 'orca', online: true },
  },
};
