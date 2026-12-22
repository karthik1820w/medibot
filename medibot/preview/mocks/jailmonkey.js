export default { isJailBroken: () => new URLSearchParams(location.search).get('rooted') === '1' };
