require('dotenv').config();
const express = require('express');
const { Client, GatewayIntentBits, PermissionsBitField, ChannelType, EmbedBuilder, REST, Routes, SlashCommandBuilder } = require('discord.js');
const { GoogleGenAI, Type } = require('@google/genai');

// 1. خادم ويب لإبقاء البوت مستيقظاً على Render
const app = express();
app.get('/', (req, res) => res.send('🤖 بوت الإدارة الذكي يعمل بكامل طاقته!'));
app.listen(process.env.PORT || 3000, () => console.log('🌐 خادم الويب جاهز'));

// 2. تهيئة عميل ديسكورد (بدون الحاجة لأي Intents مقيدة)
const client = new Client({
    intents: [
        GatewayIntentBits.Guilds
    ]
});

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// 3. تعريف أدوات الذكاء الاصطناعي للتحكم في السيرفر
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
                    categoryName: { type: Type.STRING, description: 'اسم القسم الذي توضع بداخله الغرفة (اختياري)' },
                    lockForEveryone: { type: Type.BOOLEAN, description: 'هل يتم قفل الغرفة بحيث لا يكتب فيها الأعضاء العاديون؟' }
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

// 4. تسجيل أمر السلاش /ai تلقائياً عند تشغيل البوت
client.once('ready', async () => {
    console.log(`✅ البوت الشامل جاهز ويعمل باسم: ${client.user.tag}`);

    const commands = [
        new SlashCommandBuilder()
            .setName('manage')
            .setDescription('أمر الذكاء الاصطناعي لإدارة السيرفر بالكامل')
            .addStringOption(option =>
                option.setName('command')
                    .setDescription('اكتب ما تريد من البوت فعله في السيرفر')
                    .setRequired(true)
            )
            .toJSON()
    ];

    const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
    try {
        await rest.put(Routes.applicationCommands(client.user.id), { body: commands });
        console.log('🚀 تم تسجيل أمر /ai بنجاح!');
    } catch (error) {
        console.error('خطأ في تسجيل أمر السلاش:', error);
    }
});

// 5. استقبال وتنفيذ أمر /'manage'
client.on('interactionCreate', async (interaction) => {
    if (!interaction.isChatInputCommand() || interaction.commandName !== 'manage') return;

    if (!interaction.member.permissions.has(PermissionsBitField.Flags.Administrator)) {
        return interaction.reply({ content: '❌ هذا الأمر مخصص للأدمن فقط.', ephemeral: true });
    }

    const prompt = interaction.options.getString('command');
    await interaction.deferReply({ ephemeral: true });


    try {
        const existingChannels = interaction.guild.channels.cache.map(c => `${c.name} (${c.type === 4 ? 'قسم' : 'غرفة'})`).join(', ');

        const response = await ai.models.generateContent({
            model: 'gemini-3.5-flash-lite',
            contents: `الغرف والأقسام الموجودة حالياً في السيرفر: [${existingChannels}]\n\nأمر الأدمن: ${prompt}`,
            config: {
                systemInstruction: 'أنت مدير سيرفر ديسكورد خبير ومحترف. نفذ جميع أوامر الأدمن بدقة باستخدام الأدوات المتاحة لك (يمكنك استدعاء أكثر من أداة في نفس الوقت). صغ الإعلانات بأسلوب جذاب واحترافي مع إيموجي مناسب.',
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
                        parentCategory = interaction.guild.channels.cache.find(c => c.type === ChannelType.GuildCategory && c.name.includes(args.categoryName));
                    }

                    const permissionOverwrites = [];
                    if (args.lockForEveryone) {
                        permissionOverwrites.push({
                            id: interaction.guild.roles.everyone.id,
                            deny: [PermissionsBitField.Flags.SendMessages]
                        });
                    }

                    const created = await interaction.guild.channels.create({
                        name: args.name,
                        type: chType,
                        parent: parentCategory ? parentCategory.id : null,
                        permissionOverwrites: permissionOverwrites
                    });
                    results.push(`✅ تم إنشاء: **${created.name}** ${args.lockForEveryone ? '🔒 (مقفلة للأعضاء)' : ''}`);
                }

                else if (call.name === 'editOrDeleteChannel') {
                    const ch = interaction.guild.channels.cache.find(c => c.name.includes(args.channelName));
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
                        await ch.permissionOverwrites.edit(interaction.guild.roles.everyone, { SendMessages: false });
                        results.push(`🔒 تم قفل غرفة ${ch}`);
                    } else if (args.action === 'unlock') {
                        await ch.permissionOverwrites.edit(interaction.guild.roles.everyone, { SendMessages: true });
                        results.push(`🔓 تم فتح غرفة ${ch}`);
                    }
                }

                else if (call.name === 'sendAnnouncement') {
                    const ch = interaction.guild.channels.cache.find(c => c.name.includes(args.channelName) && c.type === ChannelType.GuildText);
                    if (!ch) {
                        results.push(`❌ لم أجد غرفة نصية باسم "${args.channelName}"`);
                        continue;
                    }
                    const embed = new EmbedBuilder()
                        .setColor('#5865F2')
                        .setTitle(args.title)
                        .setDescription(args.description)
                        .setFooter({ text: `إدارة ${interaction.guild.name}` })
                        .setTimestamp();

                    await ch.send({
                        content: args.mentionEveryone ? '@everyone' : null,
                        embeds: [embed]
                    });
                    results.push(`📢 تم نشر الإعلان في ${ch}`);
                }

                else if (call.name === 'manageRole') {
                    if (args.action === 'create') {
                        const role = await interaction.guild.roles.create({
                            name: args.roleName,
                            color: args.color || '#3498DB'
                        });
                        results.push(`🎭 تم إنشاء رتبة جديدة: **${role.name}**`);
                    } else {
                        const role = interaction.guild.roles.cache.find(r => r.name.includes(args.roleName));
                        const member = await interaction.guild.members.fetch(args.userId).catch(() => null);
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
                    const target = await interaction.guild.members.fetch(args.userId).catch(() => null);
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
                        results.push(`❌ لا أملك صلاحية معاقبة هذا العضو.`);
                    }
                }

                else if (call.name === 'clearMessages') {
                    const count = Math.min(Math.max(args.amount, 1), 100);
                    await interaction.channel.bulkDelete(count, true);
                    results.push(`🧹 تم مسح **${count}** رسالة بنجاح.`);
                }
            }

            await interaction.editReply(results.join('\n'));
        } else {
            await interaction.editReply(response.text);
        }
    } catch (error) {
        console.error(error);
        await interaction.editReply('❌ حدث خطأ أثناء تنفيذ الأمر، تأكد من صلاحيات البوت.');
    }
});

client.login(process.env.DISCORD_TOKEN);


