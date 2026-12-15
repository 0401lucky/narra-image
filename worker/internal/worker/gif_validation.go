package worker

import (
	"bytes"
	"encoding/binary"
	"errors"
	"image/gif"
)

// The provider can return a different frame count from the request. Bound the
// actual decoding and playback cost independently of the quoted target.
const (
	gifMaxDimension    = 8192
	gifMaxFrames       = 120
	gifMaxCanvasPixels = 64 << 20 // four 4096 x 4096 full-screen frames
)

var errInvalidAnimatedGIF = errors.New("渠道未返回有效的多帧 GIF 动图")

func verifyAnimatedGIF(data []byte) error {
	// DecodeAll retains every frame. Count the blocks without allocating
	// pixels first, then validate actual palettes and LZW data with image/gif.
	frames := boundedGIFFrameCount(data)
	if frames < 2 {
		return errInvalidAnimatedGIF
	}
	reader := bytes.NewReader(data)
	decoded, err := gif.DecodeAll(reader)
	if err != nil || reader.Len() != 0 || len(decoded.Image) != frames {
		return errInvalidAnimatedGIF
	}
	return nil
}

func boundedGIFFrameCount(data []byte) int {
	if len(data) < 13 || int64(len(data)) > ImageMaxBytes {
		return 0
	}
	size := readGIF(data)
	if size == nil || size.Width > gifMaxDimension || size.Height > gifMaxDimension {
		return 0
	}
	maxFrames := min(gifMaxFrames, gifMaxCanvasPixels/(size.Width*size.Height))
	frames := 0
	pos := 13 + gifColorTableBytes(data[10])
	for pos < len(data) {
		switch data[pos] {
		case 0x3b: // the trailer must be the last byte
			if pos != len(data)-1 {
				return 0
			}
			return frames
		case 0x21: // extension label followed by length-prefixed sub-blocks
			if len(data)-pos < 3 {
				return 0
			}
			// Keep fixed-size headers in sync with the standard decoder.
			switch data[pos+1] {
			case 0x01: // plain text
				if data[pos+2] != 12 {
					return 0
				}
			case 0xf9: // graphic control
				if len(data)-pos < 8 || data[pos+2] != 4 || data[pos+7] != 0 {
					return 0
				}
			case 0xff: // application
				if data[pos+2] != 11 && data[pos+2] != 10 {
					return 0
				}
			case 0xfe: // comment
			default:
				return 0
			}
			pos += 2
		case 0x2c: // image descriptor, optional palette and LZW code size
			frames++
			if frames > maxFrames || len(data)-pos < 10 {
				return 0
			}
			left := int(binary.LittleEndian.Uint16(data[pos+1:]))
			top := int(binary.LittleEndian.Uint16(data[pos+3:]))
			width := int(binary.LittleEndian.Uint16(data[pos+5:]))
			height := int(binary.LittleEndian.Uint16(data[pos+7:]))
			if width == 0 || height == 0 || left+width > size.Width || top+height > size.Height {
				return 0
			}
			pos += 10 + gifColorTableBytes(data[pos+9]) + 1
		default:
			return 0
		}
		// Never search for delimiters inside a compressed sub-block.
		for pos < len(data) && data[pos] != 0 {
			pos += 1 + int(data[pos])
		}
		pos++ // block terminator (if missing, the outer loop rejects EOF)
	}
	return 0
}

func gifColorTableBytes(packed byte) int {
	if packed&0x80 == 0 {
		return 0
	}
	return 3 << (1 + (packed & 7))
}
