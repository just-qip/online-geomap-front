def jenkinsBaseUrl = env.JENKINS_URL
def jobName        = env.JOB_NAME
def buildNumber    = env.BUILD_NUMBER
def buildUrl       = "${jenkinsBaseUrl}job/${jobName}/${buildNumber}/"

pipeline {
    agent any

    options {
        timestamps()
        timeout(time: 15, unit: 'MINUTES')
        buildDiscarder(logRotator(numToKeepStr: '15'))
    }

    environment {
        APP_NAME     = 'online-geomap-front'
        DEPLOY_DIR   = '/var/www/geomap-ui'
        BUILD_OUTPUT = 'dist'
    }

    stages {
        stage('Prepare') {
            steps {
                sh 'node --version'
                sh 'npm --version'
                echo "Build URL: ${buildUrl}"
            }
        }

        stage('Install deps') {
            steps {
                sh 'npm ci'
            }
        }

        stage('Build') {
            steps {
                sh "npm run build -- --output-path=${env.BUILD_OUTPUT}"
            }
        }

        stage('Clean old files') {
            steps {
                script {
                    // Убеждаемся, что каталог существует и это не пустая строка /
                    // защита от 'rm -rf /' при случайно пустой переменной
                    if (!env.DEPLOY_DIR?.trim()) {
                        error('DEPLOY_DIR пустой — прерываю, чтобы случайно не удалить не то')
                    }
                    sh """
                        test -d '${env.DEPLOY_DIR}'
                        find '${env.DEPLOY_DIR}' -mindepth 1 -maxdepth 1 -exec rm -rf {} +
                        echo 'Cleaned: ${env.DEPLOY_DIR}'
                        ls -la '${env.DEPLOY_DIR}'
                    """
                }
            }
        }

        stage('Deploy to /var/www') {
            steps {
                script {
                    // Ищем каталог с index.html.
                    // Порядок: dist/browser (новый builder с --output-path=dist),
                    //          dist/*/browser (старый с дефолтным outputPath),
                    //          dist (совсем старые версии Angular)
                    def sourceDir = sh(
                        returnStdout: true,
                        script: """
                            for d in ${env.BUILD_OUTPUT}/browser ${env.BUILD_OUTPUT}/*/browser ${env.BUILD_OUTPUT}; do
                                if [ -f "\$d/index.html" ]; then echo "\$d"; exit 0; fi
                            done
                        """.stripIndent()
                    ).trim()

                    if (!sourceDir) {
                        error("index.html не найден в ${env.BUILD_OUTPUT}/ — проверь outputPath и структуру сборки")
                    }
                    echo "Deploying from: ${sourceDir} -> ${env.DEPLOY_DIR}"

                    sh """
                        test -d '${env.DEPLOY_DIR}'
                        cp -a '${sourceDir}/.' '${env.DEPLOY_DIR}/'
                    """
                }
            }
        }
    }

    post {
        success {
            echo "UI deployed: ${env.DEPLOY_DIR}"
        }
        failure {
            echo 'Build or deploy failed — see logs above'
        }
    }
}
