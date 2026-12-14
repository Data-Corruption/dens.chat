//go:build windows

package main

import (
	"fmt"
	"sync/atomic"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

// The COM the spike calls, on vtables as internal/platform/host's
// comObject does, and the one object it implements: the completion
// handler ActivateAudioInterfaceAsync calls, on a thread of its own.

var (
	ole32                = windows.NewLazySystemDLL("ole32.dll")
	procCoCreateInstance = ole32.NewProc("CoCreateInstance")
	mmdevapi             = windows.NewLazySystemDLL("mmdevapi.dll")
	procActivateAsync    = mmdevapi.NewProc("ActivateAudioInterfaceAsync")

	// From the Windows 11 SDK's headers, 10.0.26100.0.
	clsidDeviceEnumerator  = guid("BCDE0395-E52F-467C-8E3D-C4579291692E")
	iidDeviceEnumerator    = guid("A95664D2-9614-4F35-A746-DE8DB63617E6")
	iidAudioClient         = guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2")
	iidAudioCaptureClient  = guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317")
	iidAudioRenderClient   = guid("F294ACFC-3146-4483-A7BF-ADDCA7C260E2")
	iidSessionManager2     = guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F")
	iidSessionControl2     = guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d")
	iidMeterInformation    = guid("C02216F6-8C67-4B5B-9D00-D008E73E0064")
	iidUnknown             = guid("00000000-0000-0000-C000-000000000046")
	iidAgileObject         = guid("94ea2b94-e9cc-49e0-c0ff-ee64ca8f5b90")
	iidCompletionHandler   = guid("41D949AB-9862-444A-80F6-C261334DA5EB")
	processLoopbackDevice  = "VAD\\Process_Loopback"
	errNoInterface         = uintptr(0x80004002)
	sOK                    = uintptr(0)
	vtBlob                 = uint16(65)
	activationTypeLoopback = uint32(1)
)

func guid(s string) windows.GUID {
	g, err := windows.GUIDFromString("{" + s + "}")
	if err != nil {
		panic(err)
	}
	return g
}

type comObject struct{ vtbl *[32]uintptr }

type hresult uint32

func (h hresult) Error() string { return fmt.Sprintf("HRESULT 0x%08X", uint32(h)) }

func (o *comObject) call(method int, args ...uintptr) error {
	r, _, _ := syscall.SyscallN(o.vtbl[method], append([]uintptr{uintptr(unsafe.Pointer(o))}, args...)...)
	if int32(r) < 0 {
		return hresult(r)
	}
	return nil
}

func (o *comObject) query(iid *windows.GUID) (*comObject, error) {
	var out *comObject
	err := o.call(0, uintptr(unsafe.Pointer(iid)), uintptr(unsafe.Pointer(&out)))
	return out, err
}

func (o *comObject) release() {
	if o != nil {
		syscall.SyscallN(o.vtbl[2], uintptr(unsafe.Pointer(o)))
	}
}

// Methods by their place in each interface's table.
const (
	getDefaultAudioEndpoint = 4  // IMMDeviceEnumerator
	activate                = 3  // IMMDevice
	initialize              = 3  // IAudioClient
	getBufferSize           = 4  //
	getMixFormat            = 8  //
	startClient             = 10 //
	stopClient              = 11 //
	getService              = 14 //
	getBuffer               = 3  // IAudioCaptureClient
	releaseBuffer           = 4  //
	getNextPacketSize       = 5  //
	renderGetBuffer         = 3  // IAudioRenderClient
	renderReleaseBuffer     = 4  //
	getCurrentPadding       = 6  // IAudioClient
	getSessionEnumerator    = 5  // IAudioSessionManager2
	sessionCount            = 3  // IAudioSessionEnumerator
	getSession              = 4  //
	sessionState            = 3  // IAudioSessionControl
	sessionDisplayName      = 4  //
	sessionProcessID        = 14 // IAudioSessionControl2
	peakValue               = 3  // IAudioMeterInformation
	getActivateResult       = 3  // IActivateAudioInterfaceAsyncOperation
)

// waveFormat is WAVEFORMATEX, packed.
type waveFormat struct {
	FormatTag      uint16
	Channels       uint16
	SamplesPerSec  uint32
	AvgBytesPerSec uint32
	BlockAlign     uint16
	BitsPerSample  uint16
	Size           uint16
}

func pcm16(rate int) waveFormat {
	return waveFormat{FormatTag: 1, Channels: 2, SamplesPerSec: uint32(rate), AvgBytesPerSec: uint32(rate) * 4, BlockAlign: 4, BitsPerSample: 16}
}

// completion is IActivateAudioInterfaceCompletionHandler, agile, its
// ActivateCompleted setting an event the caller waits on.
type completion struct {
	vtbl  *[4]uintptr
	refs  int32
	event windows.Handle
}

var completionVtbl = &[4]uintptr{
	syscall.NewCallback(func(this *completion, iid *windows.GUID, out **completion) uintptr {
		if *iid == iidUnknown || *iid == iidCompletionHandler || *iid == iidAgileObject {
			atomic.AddInt32(&this.refs, 1)
			*out = this
			return sOK
		}
		*out = nil
		return errNoInterface
	}),
	syscall.NewCallback(func(this *completion) uintptr { return uintptr(atomic.AddInt32(&this.refs, 1)) }),
	syscall.NewCallback(func(this *completion) uintptr { return uintptr(atomic.AddInt32(&this.refs, -1)) }),
	syscall.NewCallback(func(this *completion, op uintptr) uintptr {
		windows.SetEvent(this.event)
		return sOK
	}),
}

// keep holds every handler Windows may still call, so the collector
// leaves it.
var keep []*completion

// propVariant is a PROPVARIANT holding a BLOB, as amd64 lays it out.
type propVariant struct {
	vt         uint16
	r1, r2, r3 uint16
	size       uint32
	_          uint32
	data       uintptr
}

// activationParams is AUDIOCLIENT_ACTIVATION_PARAMS for a process
// loopback.
type activationParams struct {
	activationType uint32
	targetPID      uint32
	mode           uint32
}

// processLoopback activates an IAudioClient on one process tree's sound,
// included (mode 0) or excluded (mode 1).
func processLoopback(pid uint32, mode uint32) (*comObject, error) {
	params := &activationParams{activationType: activationTypeLoopback, targetPID: pid, mode: mode}
	pv := &propVariant{vt: vtBlob, size: uint32(unsafe.Sizeof(*params)), data: uintptr(unsafe.Pointer(params))}
	ev, err := windows.CreateEvent(nil, 1, 0, nil)
	if err != nil {
		return nil, err
	}
	defer windows.CloseHandle(ev)
	h := &completion{vtbl: completionVtbl, refs: 1, event: ev}
	keep = append(keep, h)
	path, _ := windows.UTF16PtrFromString(processLoopbackDevice)
	var op *comObject
	r, _, _ := procActivateAsync.Call(uintptr(unsafe.Pointer(path)), uintptr(unsafe.Pointer(&iidAudioClient)),
		uintptr(unsafe.Pointer(pv)), uintptr(unsafe.Pointer(h)), uintptr(unsafe.Pointer(&op)))
	if int32(r) < 0 {
		return nil, fmt.Errorf("ActivateAudioInterfaceAsync: %w", hresult(r))
	}
	defer op.release()
	if ev, err := windows.WaitForSingleObject(ev, 5000); err != nil || ev != windows.WAIT_OBJECT_0 {
		return nil, fmt.Errorf("the activation never completed (%v %v)", ev, err)
	}
	var hr int32
	var client *comObject
	if err := op.call(getActivateResult, uintptr(unsafe.Pointer(&hr)), uintptr(unsafe.Pointer(&client))); err != nil {
		return nil, fmt.Errorf("GetActivateResult: %w", err)
	}
	if hr < 0 {
		return nil, fmt.Errorf("the activation: %w", hresult(hr))
	}
	return client, nil
}

// defaultDevice is the default output's IMMDevice.
func defaultDevice() (*comObject, error) {
	var devices *comObject
	if r, _, _ := procCoCreateInstance.Call(uintptr(unsafe.Pointer(&clsidDeviceEnumerator)), 0, 0x17,
		uintptr(unsafe.Pointer(&iidDeviceEnumerator)), uintptr(unsafe.Pointer(&devices))); int32(r) < 0 {
		return nil, fmt.Errorf("the audio devices: %w", hresult(r))
	}
	defer devices.release()
	var dev *comObject
	if err := devices.call(getDefaultAudioEndpoint, 0, 0, uintptr(unsafe.Pointer(&dev))); err != nil {
		return nil, err
	}
	return dev, nil
}
