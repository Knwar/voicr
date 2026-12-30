<h1 align="center">Voicr</h1>

<h3 align="center">Read your script. Keep eye contact.</h3>

<p align="center">A free teleprompter and voiceover recorder that runs in your browser.</p>

<p align="center"><b>Paste your script</b> → <b>Read it aloud</b> → <b>Export</b></p>

<p align="center"><a href="#install-it">Install it</a> · <a href="#your-first-script">Your first script</a> · <a href="#good-to-know">Get help</a></p>

---

You know how you can always tell when someone is reading a script on camera, because their eyes keep drifting off to the side? That's why I built Voicr. It puts your words right under your camera and moves along as you talk.

**No account, no uploads, no cost.** Your videos, voice and scripts stay on your computer.

## Use it as a teleprompter

Recording in OBS, Zoom or anything else? Your script floats on top, right under your camera, and moves along as you talk.

![A computer screen. The script floats in a small Voicr window right under the camera, on top of the app that is recording, and moves along with the speaker.](docs/teleprompter.gif)

- **It follows your words.** Pause and it waits. Read a line again and it goes back with you.
- **You can take over any time.** Scroll with the mouse wheel, or click a word to jump there.
- **Text too small?** Make it bigger right from the floating window.
- **You can leave yourself notes.** Anything in `[square brackets]` shows up but gets skipped.

## Record a voiceover

Got a video that needs your voice? Pick the video and its captions (SRT or VTT), or paste a script and time it as the video plays. Then read along. Add your face in the corner if you like.

![Recording a voiceover, with the script over the video, the presenter in the corner and every take of a line in the side panel](docs/voiceover.png)

- **Messed up a line?** Redo just that one. Every take is kept, so you can play them one by one and pick the best.
- **Got a good camera?** Record in up to 4K at 60 fps.
- **Export what you need:** a finished MP4, just your voice, your face full screen, a file for each line, or the captions.
- **Make it yours.** Fonts, colours, text size, position, shortcuts: you can change pretty much everything.

## Install it

You need Google Chrome and [Node.js](https://nodejs.org) (version 22 or newer). Then open Terminal, or PowerShell on Windows, and run:

```sh
git clone https://github.com/Knwar/voicr.git
cd voicr
npm install
npm run dev
```

Open [http://localhost:5173](http://localhost:5173) in Chrome. That's it!

Keep the terminal open while you use Voicr, and press `Ctrl+C` there when you're done. Next time, open the same folder and run `npm run dev` again.

<details>
<summary><b>I don't have Git</b></summary>

<br>

Click the green **Code** button at the top of this page, choose **Download ZIP**, and unzip it. Open that folder in your terminal, then run `npm install` and `npm run dev`.

</details>

## Your first script

1. Click **Teleprompter** at the top, then **New script**, and paste your script.
2. Click **Use this script**, then **Start**. The first time, click **Turn on** and allow the microphone.
3. Click **Float script** and drag the window under your camera.
4. Hit record in OBS and start talking.

## Good to know

<details>
<summary><b>Which languages can it follow?</b></summary>

<br>

English, Hindi, Spanish, French, German and more. It uses Chrome's own speech recognition, on your computer, and Chrome downloads a speech pack the first time you use a language.

Punjabi and Urdu don't have one yet. For those, click **Options** and pick **Move while I speak**.

</details>

<details>
<summary><b>Where is my work saved?</b></summary>

<br>

In your browser, on your computer. Voicr keeps a copy of each video too, so delete projects you're done with to free up space. Camera takes in 4K fill it up quickly.

Clearing Chrome's site data deletes everything, so export anything you want to keep.

</details>

<details>
<summary><b>Something not working?</b></summary>

<br>

- **Microphone blocked?** Click the icon at the left of the address bar, allow the microphone, and reload.
- **`npm` not found?** Node.js isn't installed yet, or your terminal was open while you installed it. Open a new one and try again.
- **Voice a little early or late?** Adjust **Settings > All settings > Recording > Voice sync**. It fixes takes you've already recorded too.
- **The script shows up in your recording?** That happens when you record your whole screen. Record a single window or just your camera instead.
- **Hearing the video in your voice recording?** Use headphones if you play its sound while you record.
- **Not using Chrome?** Edge should work too, but I test in Chrome.

Still stuck, or got an idea? [Open an issue](https://github.com/Knwar/voicr/issues) and tell me about it.

</details>

<details>
<summary><b>Want to change the code?</b></summary>

<br>

Go for it, pull requests are welcome. Before sending one, run:

```sh
npm test
npm run build
npm run test:browser
```

The last one opens Chrome and records and exports for real, so it needs [ffmpeg](https://ffmpeg.org). On a Mac, `npm run test:voice` also checks that the script follows a real spoken voice.

</details>

## License

Free to use, change and share, even commercially, under the [Apache License 2.0](LICENSE). Just keep the license and notice files with it.

Video exporting is powered by [Mediabunny](https://mediabunny.dev), which has its own license (MPL-2.0).
