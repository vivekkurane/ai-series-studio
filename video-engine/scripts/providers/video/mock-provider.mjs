// Mock video provider: free. Turns the scene's still image into a short clip with a gentle push-in and a little handheld wobble,
// standing in for a real AI video generator so the pipeline can be tested end to end.
import { execFileSync } from "node:child_process";
import { VideoProvider } from "./video-provider.mjs";

export class MockVideoProvider extends VideoProvider {
  get name() { return "mock"; }
  async render(req) {
    if (!req.imageFile) throw new Error("mock video provider needs a start image (imageFile)");
    const frames = Math.max(30, Math.round(req.duration * 30));
    const f = `scale=${Math.round(req.width * 1.5)}:${Math.round(req.height * 1.5)},zoompan=z='1.04+0.12*on/${frames}':x='iw/2-(iw/zoom/2)+14*sin(on/7)':y='ih/2-(ih/zoom/2)+10*sin(on/9)':d=1:s=${req.width}x${req.height}:fps=30,format=yuv420p`;
    execFileSync("ffmpeg", ["-y", "-v", "error", "-loop", "1", "-framerate", "30", "-t", req.duration.toFixed(2), "-i", req.imageFile, "-vf", f,
      "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-an", req.outFile], { stdio: ["ignore", "inherit", "inherit"] });
  }
}
