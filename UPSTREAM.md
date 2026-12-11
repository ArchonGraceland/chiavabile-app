# Upstream

Forked from `devwithdave/OpenDate` at commit:

    39db64e Refactor activity and cuisine options for clarity

The fork keeps the upstream remote:

    git fetch upstream
    git log upstream/main

Merging upstream is manual. The local changes touch most screens, the profile
schema, the media pipeline and the host/relay configuration, so a straight
merge will conflict. Re-read upstream commits for protocol fixes (NIP-17,
NIP-59, Blossom, PoW) and port them by hand. Protocol fixes are the main reason
to track upstream at all.

Keep the `opendate-v1-profile` d-tag so chiavabile and OpenDate users can see
each other on the same relays.
