package worker

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"testing"
)

func TestImgBedArchiveAuthenticatesCiphertextAndIdentity(t *testing.T) {
	key := bytes.Repeat([]byte{42}, 32)
	plain := []byte("synthetic-image-content")
	sealed, err := sealImgBedArchive(plain, key, "image-one")
	if err != nil {
		t.Fatal(err)
	}
	if len(sealed) != len(plain)+imgBedArchiveOverhead || bytes.Contains(sealed, plain) {
		t.Fatal("invalid envelope size or cleartext disclosed")
	}
	again, err := sealImgBedArchive(plain, key, "image-one")
	if err != nil || bytes.Equal(again, sealed) {
		t.Fatal("sealing twice must use independent nonces")
	}
	got, err := openImgBedArchive(sealed, key, "image-one")
	if err != nil || !bytes.Equal(got, plain) {
		t.Fatalf("archive did not round trip: %v", err)
	}
	for _, tt := range []struct {
		name string
		key  []byte
		id   string
		data []byte
	}{
		{"wrong key", bytes.Repeat([]byte{43}, 32), "image-one", sealed},
		{"wrong identity", key, "image-two", sealed},
		{"truncated", key, "image-one", sealed[:imgBedArchiveOverhead]},
		{"malformed key", key[:31], "image-one", sealed},
	} {
		t.Run(tt.name, func(t *testing.T) {
			if data, err := openImgBedArchive(tt.data, tt.key, tt.id); err == nil || data != nil {
				t.Fatal("accepted incorrect identity, key or envelope")
			}
		})
	}
	for _, i := range []int{0, len(imgBedArchiveMagic), len(sealed) - 1} {
		tampered := bytes.Clone(sealed)
		tampered[i] ^= 1
		if _, err := openImgBedArchive(tampered, key, "image-one"); err == nil {
			t.Fatalf("accepted modification at byte %d", i)
		}
	}
	if _, err := sealImgBedArchive(nil, key, "image-one"); err == nil {
		t.Fatal("accepted empty image")
	}
}

func TestImgBedRecoveryRequiresExactOriginalDigestAndLength(t *testing.T) {
	key, plain := bytes.Repeat([]byte{41}, 32), []byte("generated image fixture")
	sealed, err := sealImgBedArchive(plain, key, "img-test")
	if err != nil {
		t.Fatal(err)
	}
	sha := sha256.Sum256(plain)
	got, err := verifiedImgBedRecovery(sealed, key, "img-test", hex.EncodeToString(sha[:]), int64(len(plain)))
	if err != nil || !bytes.Equal(got, plain) {
		t.Fatalf("failed to recover verified image: %v", err)
	}
	if _, err := verifiedImgBedRecovery(sealed, key, "img-test", hex.EncodeToString(sha[:]), int64(len(plain)-1)); err == nil {
		t.Fatal("incorrect length accepted")
	}
	otherSHA := sha256.Sum256([]byte("mismatched fixture"))
	if _, err := verifiedImgBedRecovery(sealed, key, "img-test", hex.EncodeToString(otherSHA[:]), int64(len(plain))); err == nil {
		t.Fatal("incorrect digest accepted")
	}
}
