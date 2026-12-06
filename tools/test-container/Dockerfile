# Pinned Linux test image for claude-tweaks' own test suite (#6645).
# The image holds no repository code: the checkout is mounted at run time.
# Pins (base digest, snapshot timestamp, git and gh versions and checksums) are
# checked by tests/test-container-image.test.js against docs/test-container.md.
FROM node:20-bookworm-slim@sha256:2cf067cfed83d5ea958367df9f966191a942351a2df77d6f0193e162b5febfc0

# Every apt call below reads a dated snapshot of the Debian archives, so a rebuild resolves the same packages.
# A snapshot's Release file passes its Valid-Until date soon after the snapshot is taken, and apt then refuses it,
# so each call turns that check off (Acquire::Check-Valid-Until=false). Without the option the build breaks later, not at once.
RUN rm -f /etc/apt/sources.list /etc/apt/sources.list.d/debian.sources \
 && printf '%s\n' \
    'deb http://snapshot.debian.org/archive/debian/20261201T000000Z/ bookworm main' \
    'deb http://snapshot.debian.org/archive/debian/20261201T000000Z/ bookworm-updates main' \
    'deb http://snapshot.debian.org/archive/debian-security/20261201T000000Z/ bookworm-security main' \
    > /etc/apt/sources.list.d/snapshot.list

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get -o Acquire::Check-Valid-Until=false update \
 && apt-get -o Acquire::Check-Valid-Until=false install -y --no-install-recommends \
    procps gawk zsh locales ca-certificates curl libcurl4 \
 && sed -i 's/^# *en_US.UTF-8 UTF-8/en_US.UTF-8 UTF-8/' /etc/locale.gen \
 && locale-gen \
 && rm -rf /var/lib/apt/lists/*

ENV LANG=en_US.UTF-8

ARG GIT_VERSION=2.56.1
ARG GIT_SHA256=f0b0bf89264b9bd2e1c640363e7529643989da76281600473c50745cd34a607f

# Build git from the pinned source tarball; the build-only packages go in the same layer.
# prefix=/usr puts git in /usr/bin as on the Ubuntu runners: a test that hands its child an env with no PATH finds the program only in the libc default path (/bin:/usr/bin).
RUN apt-get -o Acquire::Check-Valid-Until=false update \
 && apt-get -o Acquire::Check-Valid-Until=false install -y --no-install-recommends \
    build-essential libcurl4-openssl-dev libssl-dev zlib1g-dev gettext \
 && curl -fsSL -o /tmp/git.tar.xz "https://mirrors.edge.kernel.org/pub/software/scm/git/git-${GIT_VERSION}.tar.xz" \
 && echo "${GIT_SHA256}  /tmp/git.tar.xz" | sha256sum -c - \
 && tar -xJf /tmp/git.tar.xz -C /tmp \
 && make -C "/tmp/git-${GIT_VERSION}" -j"$(nproc)" prefix=/usr NO_RUST=1 NO_TCLTK=1 NO_EXPAT=1 all \
 && make -C "/tmp/git-${GIT_VERSION}" prefix=/usr NO_RUST=1 NO_TCLTK=1 NO_EXPAT=1 strip install \
 && rm -rf /tmp/git.tar.xz "/tmp/git-${GIT_VERSION}" \
 && apt-get purge -y build-essential libcurl4-openssl-dev libssl-dev zlib1g-dev gettext \
 && apt-get autoremove -y --purge \
 && rm -rf /var/lib/apt/lists/*

ARG GH_VERSION=2.106.0
ARG GH_SHA256_ARM64=5e8a0c51e1a8345f36bd0b8bb88604b6a5388df16f3ab3e3b9b6d794fa223a67
ARG GH_SHA256_AMD64=a476449fa9625413c54a3734eded62e9e480e49f421ff08e7f3b3879c059a033

# gh comes from its release archive for this image's own architecture; no apt repository is added.
RUN arch="$(dpkg --print-architecture)" \
 && case "${arch}" in \
      arm64) gh_sha="${GH_SHA256_ARM64}" ;; \
      amd64) gh_sha="${GH_SHA256_AMD64}" ;; \
      *) echo "unsupported architecture: ${arch}" >&2; exit 1 ;; \
    esac \
 && curl -fsSL -o /tmp/gh.tar.gz "https://github.com/cli/cli/releases/download/v${GH_VERSION}/gh_${GH_VERSION}_linux_${arch}.tar.gz" \
 && echo "${gh_sha}  /tmp/gh.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/gh.tar.gz -C /tmp \
 && install -m 0755 "/tmp/gh_${GH_VERSION}_linux_${arch}/bin/gh" /usr/bin/gh \
 && rm -rf /tmp/gh.tar.gz "/tmp/gh_${GH_VERSION}_linux_${arch}"

ARG JQ_VERSION=1.7.1
ARG JQ_SHA256_ARM64=4dd2d8a0661df0b22f1bb9a1f9830f06b6f3b8f7d91211a1ef5d7c4f06a8b4a5
ARG JQ_SHA256_AMD64=5942c9b0934e510ee61eb3e30273f1b3fe2590df93933a93d7c58b81d19c8ff5

# Debian bookworm's jq is 1.6, which lacks --raw-output0 (added in jq 1.7); 1.7.1 is the version Ubuntu 24.04 packages. The release binary is statically linked.
RUN arch="$(dpkg --print-architecture)" \
 && case "${arch}" in \
      arm64) jq_sha="${JQ_SHA256_ARM64}" ;; \
      amd64) jq_sha="${JQ_SHA256_AMD64}" ;; \
      *) echo "unsupported architecture: ${arch}" >&2; exit 1 ;; \
    esac \
 && curl -fsSL -o /tmp/jq "https://github.com/jqlang/jq/releases/download/jq-${JQ_VERSION}/jq-linux-${arch}" \
 && echo "${jq_sha}  /tmp/jq" | sha256sum -c - \
 && install -m 0755 /tmp/jq /usr/bin/jq \
 && rm -f /tmp/jq

# Defaults for local runs; CI's by-name values override these.
ENV GIT_AUTHOR_NAME=ci GIT_AUTHOR_EMAIL=ci@invalid.example GIT_COMMITTER_NAME=ci GIT_COMMITTER_EMAIL=ci@invalid.example

# The checkout path differs per machine and git reports dubious ownership for a mounted
# checkout owned by another uid (docs/test-container.md, check (b)), so a fixed path cannot
# be named. On the CI runner the checkout's owner and this image's user share a uid, so CI
# does not exercise this case.
RUN git config --system --add safe.directory '*'

RUN useradd --create-home --shell /bin/bash tester
USER tester
WORKDIR /home/tester
