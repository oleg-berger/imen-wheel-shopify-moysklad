// Public assets for the Direct Beauty test app. No order identifiers in image URLs.
export const appUrl = 'https://direct-beauty-imen-wheel-test.bergersport99.workers.dev';
export const mailPaths = {
  wordmark: '/mail/v1/wordmark.png',
  wheel: '/mail/v1/wheel.jpg',
  card: '/mail/v1/card.jpg',
  gift: '/mail/v1/gift.jpg',
};
export const mailImage = name => appUrl + mailPaths[name];
