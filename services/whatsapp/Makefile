SERVICE = bessel-whatsapp
BIN     = $(HOME)/.local/bin/bessel-whatsapp-reader
SYSTEMD = $(HOME)/.config/systemd/user
GO      = docker run --rm -u $(shell id -u):$(shell id -g) -e HOME=/tmp/home -e CGO_ENABLED=0 \
          -v bessel-whatsapp-go:/tmp/home -v $(CURDIR):/src -w /src golang:1.27

.PHONY: cache test build install logs uninstall

cache:
	docker run --rm -v bessel-whatsapp-go:/tmp/home golang:1.27 chown $(shell id -u):$(shell id -g) /tmp/home

test: cache
	$(GO) sh -c 'gofmt -l . && go vet ./... && go test ./...'

build: cache
	$(GO) go build -trimpath -o build/whatsapp-reader .

# Needs BESSEL_INGEST_TOKEN=<an ingest token named "whatsapp"> in ~/.config/bessel/whatsapp.env
install: build
	install -m 700 build/whatsapp-reader $(BIN)
	install -m 644 $(SERVICE).service $(SYSTEMD)/
	systemctl --user daemon-reload
	@echo "Link it with: bessel-whatsapp-reader link"

logs:
	journalctl --user -u $(SERVICE) -f

uninstall:
	systemctl --user disable --now $(SERVICE)
	$(BIN) unlink
	rm -f $(BIN) $(SYSTEMD)/$(SERVICE).service
	systemctl --user daemon-reload
