// https://taro-docs.jd.com/docs/spec-details#babel
module.exports = {
  presets: [
    ['taro', {
      framework: 'react',
      ts: true,
      compiler: 'vite',
    }],
  ],
};
