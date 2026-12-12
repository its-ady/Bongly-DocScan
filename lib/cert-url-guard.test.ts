import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { isAllowedCaRepositoryUrl } from './cert-url-guard'

describe('CA repository URL SSRF guard', () => {
  it('allows official Indian CCA and major CA repository URLs', () => {
    assert.equal(
      isAllowedCaRepositoryUrl('https://cca.gov.in/cca/sites/default/files/files/CCAIndia2022.cer'),
      true,
    )
    assert.equal(
      isAllowedCaRepositoryUrl('http://www.ncodesolutions.com/repository/ncodesubca2022.cer'),
      true,
    )
    assert.equal(
      isAllowedCaRepositoryUrl('http://repository.emudhra.com/crl/emudhra2022.crl'),
      true,
    )
  })

  it('blocks loopback, private IPs, cloud metadata, non-HTTP schemes, and arbitrary domains', () => {
    assert.equal(isAllowedCaRepositoryUrl('http://127.0.0.1/secret'), false)
    assert.equal(isAllowedCaRepositoryUrl('http://localhost:3000/api'), false)
    assert.equal(isAllowedCaRepositoryUrl('http://169.254.169.254/latest/meta-data/'), false)
    assert.equal(isAllowedCaRepositoryUrl('http://10.0.0.1/ca.cer'), false)
    assert.equal(isAllowedCaRepositoryUrl('http://192.168.1.5/ca.cer'), false)
    assert.equal(isAllowedCaRepositoryUrl('file:///etc/passwd'), false)
    assert.equal(isAllowedCaRepositoryUrl('https://evil-attacker.example.com/cca.gov.in.cer'), false)
    assert.equal(isAllowedCaRepositoryUrl('https://cca.gov.in:8443/cert.cer'), false)
  })
})
