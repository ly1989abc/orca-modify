FROM ubuntu:20.04
ARG TARGETARCH
RUN set -eux; \
    cp /etc/apt/sources.list /tmp/sources.list.orig; \
    printf 'Acquire::Retries "2";\nAcquire::http::Timeout "15";\n' > /etc/apt/apt.conf.d/99-orca-mirror; \
    updated=0; \
    for mirror in mit default; do \
      rm -rf /var/lib/apt/lists/*; \
      cp /tmp/sources.list.orig /etc/apt/sources.list; \
      if [ "$mirror" = mit ]; then \
        archive=http://mirrors.mit.edu/ubuntu; \
        ports=http://mirrors.mit.edu/ubuntu-ports; \
      else \
        archive=http://archive.ubuntu.com/ubuntu; \
        ports=http://ports.ubuntu.com/ubuntu-ports; \
      fi; \
      sed -i -E \
        -e "s#http://(archive|security)\\.ubuntu\\.com/ubuntu#${archive}#g" \
        -e "s#http://ports\\.ubuntu\\.com/ubuntu-ports#${ports}#g" \
        /etc/apt/sources.list; \
      if apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        build-essential libwayland-dev python3 libgtk-3-0 xvfb xclip \
        $(if [ "$TARGETARCH" = arm64 ]; then echo gcc-x86-64-linux-gnu libc6-dev-amd64-cross; else echo gcc-aarch64-linux-gnu libc6-dev-arm64-cross; fi); then \
        updated=1; \
        break; \
      fi; \
    done; \
    test "$updated" = 1; \
    rm -rf /tmp/sources.list.orig /var/lib/apt/lists/*
