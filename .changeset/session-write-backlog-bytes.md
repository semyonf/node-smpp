---
'@semyonf/smpp': minor
---

Add the read-only `Session.writeBacklogBytes` getter, which returns the number of bytes queued in the socket's userspace write buffer (`socket.writableLength`), so a peer that stopped reading can be detected without reaching into the private socket.
