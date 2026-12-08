A lightweight userscript that exports YouTube video transcripts as plain text (`.txt`) files, preserving chapter titles, timestamps, and the original transcript order.

Download YouTube's native transcripts as TXT files with **a single click from the Violentmonkey menu**, preserving chapter titles and timestamps.


## Output Format

The exported transcript uses the following format:

```text
Introduction
0:00:00 Welcome to the video.
0:00:05 Today we are going to discuss this topic.
0:00:12 Let's get started.
Main Topic
0:01:00 Here is the first example.
0:01:15 This is how it works.
Conclusion
0:05:30 Thank you for watching.
```

Chapter titles are included when available.

### File Specifications

| Property | Format |
|---|---|
| Filename Format | `Video Title.[Video ID].txt` |
| Encoding | UTF-8 |
| Timestamp format | `H:MM:SS` |
| Chapter titles | Included when available |
| Transcript order | Original |
| Line endings | LF |
