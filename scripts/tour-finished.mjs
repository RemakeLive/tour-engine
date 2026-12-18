export async function waitForTourFinished(page, timeoutMs = 5000) {
  let timer;
  try {
    return await Promise.race([
      page.evaluate(() => window.tour.finished),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`tour.finished did not settle within ${timeoutMs} ms`)), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
