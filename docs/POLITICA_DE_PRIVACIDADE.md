# Política de Privacidade — My Money

**Última atualização:** Dezembro de 2026  
**Aplicativo:** My Money (`com.whatmoney.app`)

O **My Money** foi desenvolvido sob a arquitetura **Local-First (Privacidade em Primeiro Lugar)**, em conformidade com a Lei Geral de Proteção de Dados (LGPD — Lei nº 13.709/2018) e as políticas da Google Play Store para aplicativos financeiros.

---

## 1. Quais dados coletamos e onde eles ficam armazenados

### 1.1. Dados financeiros cadastrados no aplicativo
Contas, saldos, limites de cheque especial, cartões de crédito, faturas, lançamentos, categorias, orçamentos e metas são **armazenados exclusivamente no seu próprio aparelho**, em banco de dados SQLite local criptografado com **SQLCipher (AES-256)** cuja chave é protegida pelo cofre de hardware **Android Keystore**.

- **Não criamos conta obrigatória em nuvem.**
- **Não vendemos, alugamos ou compartilhamos seus dados financeiros com anunciantes ou corretores de dados.**
- **Não coletamos senhas bancárias.** Jamais pedimos sua senha de banco, CPF para login ou número completo de cartão.

### 1.2. Recursos opcionais do Plano Pro
Quando você opta por utilizar recursos avançados do **My Money Pro**, apenas os dados estritamente necessários para a ação solicitada trafegam de forma criptografada (HTTPS/TLS):

1. **Agente de IA Financeiro (Planejar):**
   - Somente quando você envia uma pergunta no chat, um resumo financeiro anonimizado do mês selecionado (valores agregados, categorias, metas e descrições de lançamentos do mês, **sem nome pessoal, CPF ou dados de login**) é enviado via HTTPS ao servidor do My Money para consulta ao provedor de Inteligência Artificial.
   - O servidor atua apenas como ponte autenticada e **não armazena em banco de dados suas conversas nem seu extrato**. O histórico do chat fica salvo somente no seu aparelho e pode ser apagado a qualquer momento pelo botão **"Limpar"**.
2. **Open Finance Brasil (Pluggy — Opcional):**
   - A conexão bancária utiliza o ecossistema oficial do **Open Finance Brasil** intermediado pela **Pluggy**, com consentimento explícito feito diretamente no aplicativo/portal do seu banco.
   - O My Money recebe apenas tokens de leitura autorizados e os lançamentos/saldos sincronizados, que são gravados localmente no seu dispositivo.
3. **Importação de Extratos OFX/CSV:**
   - Todo o processamento de arquivos `.ofx` e `.csv` ocorre **100% offline no seu celular**. Nenhum arquivo enviado ao importador sai do dispositivo.

### 1.3. Assinaturas e Pagamentos
As assinaturas do plano **My Money Pro** (Mensal, Anual ou Vitalício) são processadas exclusivamente pelo **Google Play Billing**. O My Money não tem acesso aos dados do seu cartão de crédito usado na Google Play.

---

## 2. Segurança e Proteção no Dispositivo
- **Criptografia em repouso:** Banco local protegido com SQLCipher (AES-256) e chave no Android Keystore.
- **Biometria e PIN:** Proteção opcional por biometria nativa (digital/rosto) e PIN de 6 dígitos armazenado apenas como hash criptográfico (PBKDF2-SHA256 com salt aleatório).
- **Tela Privada (`FLAG_SECURE`):** Proteção contra exposição de saldos na lista de aplicativos recentes e capturas de tela acidentais.
- **Sem backup automático em nuvem não autorizado:** `android:allowBackup="false"` impede extração não autorizada do banco via cabo USB/ADB.

---

## 3. Seus Direitos (LGPD) e Exclusão de Dados
Como seus dados financeiros residem apenas no seu aparelho, você tem controle total e imediato:
- **Exclusão completa:** Você pode apagar todos os dados financeiros a qualquer momento nas Configurações ou desinstalando o aplicativo do celular.
- **Revogação do Open Finance:** Você pode remover qualquer conexão bancária dentro do aplicativo e revogar o consentimento diretamente no aplicativo do seu banco a qualquer momento.

---

## 4. Contato do Controlador de Dados
Para dúvidas sobre privacidade, suporte ou solicitações relacionadas à LGPD, entre em contato pelo e-mail de suporte oficial informado na página do aplicativo na Google Play Store:
- **E-mail:** `suporte@whatmoney.app` *(substitua pelo seu e-mail comercial antes de publicar)*
