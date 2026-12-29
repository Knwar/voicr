# Voicr

**A free teleprompter and voiceover recorder that runs in your browser.**

You know how you can always tell when someone is reading a script on camera, because their eyes keep drifting off to the side? That's why I built Voicr. It puts your words right under your webcam, and it scrolls along as you talk.

![The script moving along as the words are spoken](docs/teleprompter.gif)

There's no account and nothing gets uploaded. Your videos, voice and scripts stay on your computer.

## What can I do with it?

### Use it as a teleprompter

Recording in OBS, Zoom or anything else? Paste your script, float it above your other windows, and start talking.

- **It follows your words.** Pause and it waits. Read a line again and it goes back with you.
- **You can take over any time.** Scroll with the mouse wheel, or click a word to jump there.
- **You can leave yourself notes.** Anything in `[square brackets]` shows up but gets skipped.
- **Don't want it listening for words?** It can simply move while you speak, or scroll at a steady speed.

### Record a voiceover

Got a video that needs your voice? Open it with its captions (SRT or VTT), or paste a script and time it as the video plays. Then read along and record.

![Recording a voiceover with captions over the video](docs/voiceover.png)

- **Messed up one line?** Redo just that line. Your other takes stay as they are.
- **Want your face in it?** Record your webcam too, and add it to the corner of the video.
- **Export what you need:** a finished MP4, just your voice (WAV or M4A), a separate file for each line, or the captions.

### Make it yours

Fonts, colours, text size, position, shortcuts: you can change pretty much everything. Save a setup you like and switch back to it whenever you want.

## Installing it

You'll need two things first:

- **Google Chrome** on a computer. Edge should work too, but I test in Chrome.
- **[Node.js](https://nodejs.org)**, version 22 or newer. Grab the LTS version from their site and click through the installer.

**1. Get the code.** Open Terminal (or PowerShell on Windows) and run:

```sh
git clone https://github.com/Knwar/voicr.git
cd voicr
```

No Git? Click the green **Code** button at the top of this page, choose **Download ZIP**, unzip it, and open that folder in your terminal.

**2. Install it.** You only do this once:

```sh
npm install
```

**3. Start it:**

```sh
npm run dev
```

**4. Open [http://localhost:5173](http://localhost:5173) in Chrome.** That's it!

Keep the terminal open while you use Voicr. Press `Ctrl+C` there when you're done. Next time, open the same folder and run `npm run dev` again.

## Your first script

1. Click **Teleprompter** and paste your script.
2. Click **Use this script**, then **Start**.
3. The first time, click **Turn on** and allow the microphone.
4. Click **Float script** and drag the window under your camera.
5. Hit record in OBS and start talking.

## Good to know

- **Following your words uses Chrome's own speech recognition, on your computer.** Chrome downloads a speech pack the first time you use a language.
- **Not every language has one.** English, Hindi, Spanish, French, German and more do. Punjabi and Urdu don't yet, so pick **Move while I speak** for those.
- **Recording your whole screen?** The floating script will show up in it. Record a single window or just your camera instead.
- **Use headphones** if you play the video's sound while recording.
- **Your work is saved in your browser.** Clearing Chrome's site data deletes it, so export anything you want to keep.

## Something not working?

- **Microphone blocked?** Click the icon at the left of the address bar, allow the microphone, and reload.
- **`npm` not found?** Node.js isn't installed yet, or your terminal was open while you installed it. Open a new one and try again.
- **Voice a little early or late?** Adjust **Settings > Recording > Voice sync**. It fixes takes you've already recorded too.

Still stuck, or got an idea? [Open an issue](https://github.com/Knwar/voicr/issues) and tell me about it.

## Want to change something?

Go for it, pull requests are welcome. Before sending one, run:

```sh
npm test
npm run build
npm run test:browser
```

The last one opens Chrome and records and exports for real, so it needs [ffmpeg](https://ffmpeg.org). On a Mac, `npm run test:voice` also checks that the script follows a real spoken voice.

## License

Free to use, change and share, even commercially, under the [Apache License 2.0](LICENSE). Just keep the license and notice files with it.

Video exporting is powered by [Mediabunny](https://mediabunny.dev), which has its own license (MPL-2.0).
