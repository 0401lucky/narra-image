package worker

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"errors"
)

// The archive is a document, not a public image. Recovery needs the original
// internal asset identity and its independent, Narra-held 256-bit key.
const (
	imgBedArchiveMagic    = "NARRAIG1"
	imgBedArchiveNonce    = 12
	imgBedArchiveTag      = 16
	imgBedArchiveKeyBytes = 32
	imgBedArchiveOverhead = len(imgBedArchiveMagic) + imgBedArchiveNonce + imgBedArchiveTag
)

var errImgBedArchiveEnvelope = errors.New("invalid ImgBed archive envelope")

func imgBedArchiveAEAD(key []byte, assetID string) (cipher.AEAD, []byte, error) {
	if len(key) != imgBedArchiveKeyBytes || len(assetID) == 0 || len(assetID) > 256 {
		return nil, nil, errImgBedArchiveEnvelope
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, nil, errImgBedArchiveEnvelope
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, nil, errImgBedArchiveEnvelope
	}
	return aead, []byte(imgBedArchiveMagic + "\x00" + assetID), nil
}

func sealImgBedArchive(plain, dataKey []byte, assetID string) ([]byte, error) {
	if len(plain) == 0 || int64(len(plain)) > ImageMaxBytes {
		return nil, errImgBedArchiveEnvelope
	}
	aead, aad, err := imgBedArchiveAEAD(dataKey, assetID)
	if err != nil {
		return nil, err
	}
	prefix := len(imgBedArchiveMagic)
	out := make([]byte, prefix+imgBedArchiveNonce, len(plain)+imgBedArchiveOverhead)
	copy(out, imgBedArchiveMagic)
	if _, err := rand.Read(out[prefix:]); err != nil {
		return nil, errImgBedArchiveEnvelope
	}
	return aead.Seal(out, out[prefix:], plain, aad), nil
}

func openImgBedArchive(sealed, dataKey []byte, assetID string) ([]byte, error) {
	if len(sealed) <= imgBedArchiveOverhead || int64(len(sealed)) > ImageMaxBytes+int64(imgBedArchiveOverhead) ||
		!bytes.Equal(sealed[:len(imgBedArchiveMagic)], []byte(imgBedArchiveMagic)) {
		return nil, errImgBedArchiveEnvelope
	}
	aead, aad, err := imgBedArchiveAEAD(dataKey, assetID)
	if err != nil {
		return nil, err
	}
	nonce := sealed[len(imgBedArchiveMagic) : len(imgBedArchiveMagic)+imgBedArchiveNonce]
	body := sealed[len(imgBedArchiveMagic)+imgBedArchiveNonce:]
	plain, err := aead.Open(nil, nonce, body, aad)
	if err != nil {
		return nil, errImgBedArchiveEnvelope
	}
	return plain, nil
}
