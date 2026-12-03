# Linux Shared Folder media worker

Build this directory for AMD64. The image checks the pinned FFmpeg and ffprobe binaries before accepting work. Run the included Compose service on a Linux host with Landlock ABI 3 or newer. Configure the application and worker with the same absolute paths inside their separate containers.

Use a dedicated media-only host directory for the handoff. Create its six child directories before starting either service. Keep cache and partial directories on the same mount in the worker so publication can use a single atomic rename.

| Directory | Website UID 10001 | Worker UID 10002 |
| --- | --- | --- |
| Originals | Read and write | Read-only bind mount |
| Media jobs | Create and remove directory entries | Read and remove directory entries |
| Media partial, cache and status | Read results and remove expired entries | Create, read and remove directory entries |
| Media cancel | Create and remove directory entries | Read-only bind mount |
| Media locks | No access required | Create and hold the worker lock |

Assign the app and worker shared GID 10001. Retain group access on handoff directories and set the setgid bit. Give media directories group write only where both identities need to remove entries. Ensure app-created job descriptors are group-readable before enabling the worker. Keep other application-private storage outside the worker handoff mount. Set APP_SHARED_FOLDER_MEDIA_HANDOFF_ROOT on the app to the same path as CBELL_MEDIA_SYSTEM_ROOT on the worker. Mount the handoff directory parent into the app so the configured handoff root and its children are ordinary directories in the app namespace. Mount only the dedicated handoff directory into the worker.

Keep at least 100 GiB of free-space reserve plus the admitted job's output cap on the handoff volume. After an interrupted publication, retain the queue and hidden publication receipts with their cache. Stop the worker before inspecting or restoring both together. FFmpeg and ffprobe receive only the input and output descriptors opened by the worker. Landlock restricts their pathname access to the executables and their runtime libraries.

The Linux fixture suite is in [verify_media_worker.py](verify_media_worker.py). Mount the file read-only into /opt/cbell-media and run it as the image user with Python. The suite generates its own audio and video.
