require('dotenv').config();
const express = require('express');
const { Client, GatewayIntentBits, PermissionsBitField, ChannelType, EmbedBuilder } = require('discord.js');
const { GoogleGenAI, Type } = require('@google/genai');

// 1. خادم ويب لإبقاء البوت مستيقظاً على Render
const app = express();
app.get('/', (req, res) => res.send('🤖 بوت الإدارة الذكي يعمل بكامل طاقته!'));
app.listen(process.env.PORT || 3000, () => console.log('🌐 خادم الويب جاهز'));

// 2. تهيئة عميل ديسكورد بكل الصلاحيات اللازمة
const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers
    ]
});

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// 3. جميع أدوات التحكم الكاملة في السيرفر
const serverTools = [{
    functionDeclarations: [
        {
            name: 'createChannel',
            description: 'إنشاء قسم (category) أو غرفة نصية (text) أو غرفة صوتية (voice) جديدة',
            parameters: {
                type: Type.OBJECT,
                properties: {
                    name: { type: Type.STRING, description: 'اسم الغرفة أو القسم' },
                    type: { type: Type.STRING, description: 'نوعها: text أو voice أو category' },
                    categoryName: { type: Type.STRING, description: 'اسم القسم الذي توضع بداخله الغرفة (اختياري)' }
                },
                required: ['name', 'type']
            }
        },
        {
            name: 'editOrDeleteChannel',
            description: 'تعديل اسم غرفة، حذفها، أو قفلها/فتحها أمام الأعضاء',
            parameters: {
                type: Type.OBJECT,
                properties: {
                    channelName: { type: Type.STRING, description: 'اسم الغرفة المستهدفة' },
                    action: { type: Type.STRING, description: 'الإجراء: rename أو delete أو lock أو unlock' },
                    newName: { type: Type.STRING, description: 'الاسم الجديد في حالة اختيار rename' }
                },
                required: ['channelName', 'action']
            }
        },
        {
            name: 'sendAnnouncement',
            description: 'كتابة ونشر إعلان احترافي داخل مربع منسق (Embed) في غرفة محددة',
            parameters: {
                type: Type.OBJECT,
                properties: {
                    channelName: { type: Type.STRING, description: 'اسم الغرفة المراد النشر فيها' },
                    title: { type: Type.STRING, description: 'عنوان الإعلان' },
                    description: { type: Type.STRING, description: 'نص وتفاصيل الإعلان' },
                    mentionEveryone: { type: Type.BOOLEAN, description: 'هل يتم عمل منشن @everyone؟' }
                },
                required: ['channelName', 'title', 'description']
            }
        },
        {
            name: 'manageRole',
            description: 'إنشاء رتبة جديدة أو إعطاء/سحب رتبة من عضو',
            parameters: {
                type: Type.OBJECT,
                properties: {
                    action: { type: Type.STRING, description: 'create لإنشاء رتبة، give لإعطاء رتبة، remove لسحب رتبة' },
                    roleName: { type: Type.STRING, description: 'اسم الرتبة' },
                    color: { type: Type.STRING, description: 'لون الرتبة بصيغة Hex مثل #FF0000 (اختياري)' },
                    userId: { type: Type.STRING, description: 'معرف العضو ID في حالة give أو remove' }
                },
                required: ['action', 'roleName']
            }
        },
        {
            name: 'moderateMember',
            description: 'معاقبة عضو: طرد (kick) أو حظر (ban) أو كتم مؤقت (timeout)',
            parameters: {
                type: Type.OBJECT,
                properties: {
                    userId: { type: Type.STRING, description: 'معرف العضو (ID)' },
                    action: { type: Type.STRING, description: 'kick أو ban أو timeout' },
                    reason: { type: Type.STRING, description: 'سبب العقوبة' }
                },
                required: ['userId', 'action', 'reason']
            }
        },
        {
            name: 'clearMessages',
            description: 'مسح وحذف عدد معين من الرسائل في الغرفة الحالية',
            parameters: {
                type: Type.OBJECT,
                properties: {
                    amount: { type: Type.INTEGER, description: 'عدد الرسائل المراد حذفها (من 1 إلى 100)' }
                },
                required: ['amount']
            }
        }
    ]
}];

client.once('ready', () => {
    console.log(`✅ البوت الشامل جاهز ويعمل باسم: ${client.user.tag}`);
});

client.on('messageCreate', async (message) => {
    if (message.author.bot || !message.guild) return;

    const isAdmin = message.member.permissions.has(PermissionsBitField.Flags.Administrator);

    // ==========================================
    // 1. نظام الحماية الذكي التلقائي للأعضاء العاديين
    // ==========================================
    if (!isAdmin && message.content.length > 2) {
        try {
            const modCheck = await ai.models.generateContent({
                model: 'gemini-2.5-flash',
                contents: `قيم هذه الرسالة في سيرفر ديسكورد. هل تحتوي على:
- سب أو شتم أو قذف: أجب بكلمة KICK
- روابط احتيالية أو إعلانات لسيرفرات أخرى أو سبام مزعج: أجب بكلمة TIMEOUT
- رسالة طبيعية: أجب بكلمة SAFE
أجب بكلمة واحدة فقط (SAFE أو TIMEOUT أو KICK).
الرسالة: "${message.content}"`
            });

            const verdict = modCheck.text.trim().toUpperCase();

            if (verdict.includes('KICK')) {
                await message.delete().catch(() => {});
                if (message.member.kickable) {
                    await message.member.kick('سب وشتم (حماية الذكاء الاصطناعي)');
                    await message.channel.send(`🛡️ تم طرد **${message.author.tag}** تلقائياً بسبب التلفظ بألفاظ مسيئة.`);
                }
                return;
            } else if (verdict.includes('TIMEOUT')) {
                await message.delete().catch(() => {});
                if (message.member.moderatable) {
                    await message.member.timeout(10 * 60 * 1000, 'نشر روابط أو سبام');
                    await message.channel.send(`⏳ تم كتم **${message.author.tag}** لمدة 10 دقائق بسبب مخالفة القوانين.`);
                }
                return;
            }
        } catch (err) {
            console.error('خطأ في الحماية التلقائية:', err);
        }
    }

    // ==========================================
    // 2. لوحة تحكم الأدمن الشاملة (!ai)
    // ==========================================
    if (message.content.startsWith('!ai') && isAdmin) {
        const prompt = message.content.slice(3).trim();
        if (!prompt) {
            return message.reply('💡 اكتب أي أمر تريده بعد `!ai`، مثلاً:\n- `!ai أنشئ قسم للألعاب وبداخله غرفة ببجي وغرفة صوتية`\n- `!ai اقفل غرفة الشات العام`\n- `!ai اكتب إعلان عن بطولة اليوم في غرفة الإعلانات مع منشن للكل`\n- `!ai امسح 20 رسالة`');
        }

        const loadingMsg = await message.reply('⏳ جاري التنفيذ...');

        try {
            // جمع قائمة الغرف الحالية لمساعدة الذكاء الاصطناعي على فهم السيرفر
            const existingChannels = message.guild.channels.cache.map(c => `${c.name} (${c.type === 4 ? 'قسم' : 'غرفة'})`).join(', ');

            const response = await ai.models.generateContent({
                model: 'gemini-2.5-flash',
                contents: `الغرف والأقسام الموجودة حالياً في السيرفر: [${existingChannels}]\n\nأمر الأدمن: ${prompt}`,
                config: {
                    systemInstruction: 'أنت مدير سيرفر ديسكورد خبير ومحترف. نفذ جميع أوامر الأدمن بدقة باستخدام الأدوات المتاحة لك (يمكنك استدعاء أكثر من أداة في نفس الوقت إذا طلب الأدمن إنشاء عدة غرف أو أقسام). صغ الإعلانات بأسلوب جذاب واحترافي باللغة العربية مع إيموجي مناسب.',
                    tools: serverTools
                }
            });

            if (response.functionCalls && response.functionCalls.length > 0) {
                let results = [];

                for (const call of response.functionCalls) {
                    const args = call.args;

                    if (call.name === 'createChannel') {
                        let chType = ChannelType.GuildText;
                        if (args.type === 'voice') chType = ChannelType.GuildVoice;
                        if (args.type === 'category') chType = ChannelType.GuildCategory;

                        let parentCategory = null;
                        if (args.categoryName && chType !== ChannelType.GuildCategory) {
                            parentCategory = message.guild.channels.cache.find(c => c.type === ChannelType.GuildCategory && c.name.includes(args.categoryName));
                        }

                        const created = await message.guild.channels.create({
                            name: args.name,
                            type: chType,
                            parent: parentCategory ? parentCategory.id : null
                        });
                        results.push(`✅ تم إنشاء: **${created.name}**`);
                    }

                    else if (call.name === 'editOrDeleteChannel') {
                        const ch = message.guild.channels.cache.find(c => c.name.includes(args.channelName));
                        if (!ch) {
                            results.push(`❌ لم أجد غرفة باسم "${args.channelName}"`);
                            continue;
                        }
                        if (args.action === 'rename' && args.newName) {
                            await ch.setName(args.newName);
                            results.push(`✏️ تم تغيير اسم الغرفة إلى **${args.newName}**`);
                        } else if (args.action === 'delete') {
                            await ch.delete();
                            results.push(`🗑️ تم حذف غرفة **${args.channelName}**`);
                        } else if (args.action === 'lock') {
                            await ch.permissionOverwrites.edit(message.guild.roles.everyone, { SendMessages: false });
                            results.push(`🔒 تم قفل غرفة ${ch}`);
                        } else if (args.action === 'unlock') {
                            await ch.permissionOverwrites.edit(message.guild.roles.everyone, { SendMessages: true });
                            results.push(`🔓 تم فتح غرفة ${ch}`);
                        }
                    }

                    else if (call.name === 'sendAnnouncement') {
                        const ch = message.guild.channels.cache.find(c => c.name.includes(args.channelName) && c.type === ChannelType.GuildText);
                        if (!ch) {
                            results.push(`❌ لم أجد غرفة نصية باسم "${args.channelName}"`);
                            continue;
                        }
                        const embed = new EmbedBuilder()
                            .setColor('#5865F2')
                            .setTitle(args.title)
                            .setDescription(args.description)
                            .setFooter({ text: `إدارة ${message.guild.name}` })
                            .setTimestamp();

                        await ch.send({
                            content: args.mentionEveryone ? '@everyone' : null,
                            embeds: [embed]
                        });
                        results.push(`📢 تم نشر الإعلان في ${ch}`);
                    }

                    else if (call.name === 'manageRole') {
                        if (args.action === 'create') {
                            const role = await message.guild.roles.create({
                                name: args.roleName,
                                color: args.color || '#3498DB'
                            });
                            results.push(`🎭 تم إنشاء رتبة جديدة: **${role.name}**`);
                        } else {
                            const role = message.guild.roles.cache.find(r => r.name.includes(args.roleName));
                            const member = await message.guild.members.fetch(args.userId).catch(() => null);
                            if (role && member) {
                                if (args.action === 'give') {
                                    await member.roles.add(role);
                                    results.push(`➕ تم إعطاء رتبة **${role.name}** للعضو ${member.user.tag}`);
                                } else if (args.action === 'remove') {
                                    await member.roles.remove(role);
                                    results.push(`➖ تم سحب رتبة **${role.name}** من العضو ${member.user.tag}`);
                                }
                            } else {
                                results.push(`❌ تأكد من اسم الرتبة أو آيدي العضو.`);
                            }
                        }
                    }

                    else if (call.name === 'moderateMember') {
                        const target = await message.guild.members.fetch(args.userId).catch(() => null);
                        if (!target) {
                            results.push(`❌ لم أجد عضواً بهذا الآيدي.`);
                            continue;
                        }
                        if (args.action === 'kick' && target.kickable) {
                            await target.kick(args.reason);
                            results.push(`👢 تم طرد **${target.user.tag}** | السبب: ${args.reason}`);
                        } else if (args.action === 'ban' && target.bannable) {
                            await target.ban({ reason: args.reason });
                            results.push(`🔨 تم حظر **${target.user.tag}** نهائياً | السبب: ${args.reason}`);
                        } else if (args.action === 'timeout' && target.moderatable) {
                            await target.timeout(60 * 60 * 1000, args.reason);
                            results.push(`🔇 تم كتم **${target.user.tag}** لمدة ساعة | السبب: ${args.reason}`);
                        } else {
                            results.push(`❌ لا أملك صلاحية معاقبة هذا العضو (ارفع رتبتي فوقه).`);
                        }
                    }

                    else if (call.name === 'clearMessages') {
                        const count = Math.min(Math.max(args.amount, 1), 100);
                        await message.channel.bulkDelete(count, true);
                        results.push(`🧹 تم مسح **${count}** رسالة بنجاح.`);
                    }
                }

                await loadingMsg.edit(results.join('\n')).catch(() => message.channel.send(results.join('\n')));
            } else {
                await loadingMsg.edit(response.text);
            }
        } catch (error) {
            console.error(error);
            await loadingMsg.edit('❌ حدث خطأ أثناء تنفيذ الأمر، تأكد من صلاحيات البوت.');
        }
        return;
    }

    // ==========================================
    // 3. الرد الذكي التلقائي عند منشن البوت (@Bot)
    // ==========================================
    if (message.mentions.has(client.user) && !message.mentions.everyone) {
        const question = message.content.replace(/<@!?[0-9]+>/g, '').trim();
        if (!question) return message.reply('أهلاً بك! كيف يمكنني مساعدتك اليوم؟');

        try {
            const chatResponse = await ai.models.generateContent({
                model: 'gemini-2.5-flash',
                contents: question,
                config: {
                    systemInstruction: `أنت البوت الذكي الرسمي لسيرفر "${message.guild.name}". أجب عن أسئلة الأعضاء بلباقة واختصار باللغة العربية.`
                }
            });
            await message.reply(chatResponse.text);
        } catch (err) {
            console.error('خطأ في الرد التلقائي:', err);
        }
    }
});

client.login(process.env.DISCORD_TOKEN);
