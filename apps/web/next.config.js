/** @type {import('next').NextConfig} */
module.exports = {
  reactStrictMode: true,
  // scripts/deploy-web.sh збирає в окрему теку, щоб не ламати працюючу.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // Веб-пульт живе поряд з API на сервері; секрети — з env.
  env: {},
};
