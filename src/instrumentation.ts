/** Next.js instrumentation (experimental.instrumentationHook): install the error inbox capture on the server. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { installErrorCapture } = await import("./lib/errors/server-capture");
    installErrorCapture();
  }
}
