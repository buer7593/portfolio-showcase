package provider

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
)

// Native allowance polling is keyed by provider/user. Keep explicit shared
// readings by saved-account identity so an unbound native poll cannot erase
// the management page's reading or attribute it to a replacement sign-in.
var sharedQuotaReadingsMu sync.Mutex

func sharedQuotaReadingValid(account string, q SubscriptionQuota) bool {
	agent, _, ok := sharedAccountParts(account)
	return ok && agent == q.Provider && q.SharedAccount == account && q.User != "" && q.ReadAt != nil
}

func sharedQuotaReadingsPath() string {
	return filepath.Join(filepath.Dir(Path()), "shared-quota-readings.json")
}

func readSharedQuotaReadings() (map[string]SubscriptionQuota, error) {
	raw, err := os.ReadFile(sharedQuotaReadingsPath())
	if os.IsNotExist(err) {
		return map[string]SubscriptionQuota{}, nil
	}
	var readings map[string]SubscriptionQuota
	if err != nil || json.Unmarshal(raw, &readings) != nil || readings == nil {
		return nil, ErrSharedQuotaCache
	}
	for account, q := range readings {
		if account != q.SharedAccount || !sharedQuotaReadingValid(account, q) {
			return nil, ErrSharedQuotaCache
		}
	}
	return readings, nil
}

func sharedQuotaReadings() (map[string]SubscriptionQuota, error) {
	sharedQuotaReadingsMu.Lock()
	defer sharedQuotaReadingsMu.Unlock()
	return readSharedQuotaReadings()
}

func keepSharedQuotaReading(q SubscriptionQuota) error {
	sharedQuotaReadingsMu.Lock()
	defer sharedQuotaReadingsMu.Unlock()
	if !sharedQuotaReadingValid(q.SharedAccount, q) {
		return ErrSharedQuotaCache
	}
	readings, err := readSharedQuotaReadings()
	if err != nil {
		return err
	}
	readings[q.SharedAccount] = q
	raw, err := json.Marshal(readings)
	if err != nil || writeFileAtomic(sharedQuotaReadingsPath(), raw) != nil {
		return ErrSharedQuotaCache
	}
	verified, err := readSharedQuotaReadings()
	if err != nil || verified[q.SharedAccount].ReadAt == nil || !verified[q.SharedAccount].ReadAt.Equal(*q.ReadAt) {
		return ErrSharedQuotaCache
	}
	return nil
}
