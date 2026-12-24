// Install from protected SCM. The worker provides a fresh, prebuilt trusted/
// tree and writable job storage. See docs/ci.md for the mount contract.
pipeline {
  agent { label 'portal-pilot-replay' }
  options {
    skipDefaultCheckout()
    disableConcurrentBuilds()
    timeout(time: 20, unit: 'MINUTES')
    buildDiscarder(logRotator(numToKeepStr: '20', artifactDaysToKeepStr: '7'))
  }
  parameters {
    choice(name: 'SELECTION', choices: ['all', 'smoke', 'auth', 'pending', 'layout', 'visual', 'popup'])
    choice(name: 'ENGINE', choices: ['all', 'chromium', 'firefox', 'webkit'])
    choice(name: 'PORTAL_BUILD', choices: ['good', 'renamed'])
  }
  stages {
    stage('Check approved inventory') {
      steps { dir('trusted') { sh './ci/run-selection validate' } }
    }
    stage('Replay') {
      steps {
        // Keep the product failure while still testing the evaluator.
        catchError(buildResult: 'FAILURE', stageResult: 'FAILURE', catchInterruptions: false) {
          dir('trusted') { sh './ci/run-selection replay' }
        }
      }
      post {
        always {
          archiveArtifacts artifacts: 'trusted/artifacts/runs/**,trusted/.runner/runs/**',
            allowEmptyArchive: false, fingerprint: true
          junit testResults: 'trusted/artifacts/export/replay/junit.xml', allowEmptyResults: false
          script {
            if (env.RESTRICTED_HTML_APPROVED == 'true') {
              publishHTML target: [reportDir: 'trusted/artifacts/export/replay/html',
                reportFiles: 'index.html', reportName: 'Sentinel — Restricted replay',
                keepAll: true, alwaysLinkToLastBuild: false, allowMissing: false]
            }
          }
        }
      }
    }
    stage('Verify labelled failures') {
      steps { dir('trusted') { sh './ci/run-selection controls' } }
      post {
        always {
          archiveArtifacts artifacts: 'trusted/artifacts/export/controls/**',
            allowEmptyArchive: false, fingerprint: true
        }
      }
    }
  }
}
